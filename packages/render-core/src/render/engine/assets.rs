use super::raster::{ensure_asset_uploaded, UploadOutcome};
use super::resource_needs::ResourceChange;
use super::resources::pinned_assets::AssetRegistration;
use super::{image_upload_fits, RenderState};
use crate::render::images::{fit_device_footprint, AssetFootprint};
use crate::render::Clock;
use skia_safe::{AlphaType, ColorType, Data, Image, ImageInfo};
use std::sync::Arc;

/// One registered image asset. THREE layers, finest-to-coarsest cost to rebuild:
///   * `registration`: the immutable logical source. Encoded registrations
///     retain PNG/JPEG bytes; RGBA registrations retain raw pixels and dimensions.
///     The value is shared with pinned export history by `Arc`, never copied on
///     replacement. Only encoded registrations require `from_encoded` (a DECODE).
///   * `cpu_source`: the DECODED raster, made non-texture (CPU-backed) so it
///     survives a GPU-texture eviction. For the ENCODED path it is decoded ONCE
///     from `bytes` (the `from_encoded` stall the C.5 caveat names); for the
///     RGBA path it is built UP FRONT at register time from the raw pixels
///     (`images::raster_from_data`: NO decode), so the render-thread decode is
///     eliminated. Re-uploading to the GPU reads from here, NOT from `bytes`, so
///     a re-upload after eviction costs zero `from_encoded` (the keep-source
///     contract of 8b.2), and an RGBA asset NEVER pays a decode at all.
///   * `gpu_texture`: the GPU `Image` the paint walk samples. The EVICTABLE
///     layer: 8b.2's cross-pool eviction drops this (frees VRAM) while keeping
///     `cpu_source`, so the next reference re-uploads cheaply via
///     `new_texture_image` (no decode).
///
/// `mipmapped` records whether the resident `gpu_texture` carries a mip chain
/// (8e.1 GATED MIPMAPS): mip levels are attached ONLY when a referencing visible
/// node draws the asset BELOW its native pixel size (downscale: where mipmaps
/// kill aliasing). An asset only ever drawn at/above native size uploads PLAIN
/// (no mip chain → −1/3 VRAM, no `MipmapMode` on its sampling). The flag drives
/// (a) the per-tile sampling mode the provider exposes and (b) the VRAM estimate
/// (a plain texture has no +1/3 mip overhead). Re-evaluated on every (re)upload:
/// a re-uploaded asset re-applies the current downscale decision.
///
/// `last_used` is the frame the asset's GPU texture was last referenced by a
/// VISIBLE node: the LRU key for cold-asset eviction.
///
/// Decoding and resampling run on `RasterPrep`'s workers where the host has
/// threads (native); the render thread only uploads finished rasters. Without
/// threads (wasm) they run inline at first paint (the `render()` post-pass).
pub(crate) struct AssetEntry {
    pub(super) registration: Arc<AssetRegistration>,
    /// The decoded raster (non-texture / CPU-backed), kept across GPU eviction
    /// so a re-upload never re-decodes. `None` until first decode, after a
    /// budget drop, and always where the preparation service keeps the decoded
    /// source itself (`raster_prep::remote`, the web worker).
    pub(super) cpu_source: Option<Image>,
    /// The source's native pixel size once any preparation decoded it: kept
    /// when `cpu_source` is dropped or held elsewhere, so the image still
    /// draws and sizes its uploads. `(0, 0)` until known.
    pub(super) native_px: (u32, u32),
    /// Successive 2×2 halvings of `cpu_source`, made as resamples needed them,
    /// so the next resample starts from the nearest one rather than from the
    /// full source (`raster_prep::downsample_from`). Dropped with the source.
    pub(super) cpu_levels: Vec<Image>,
    /// A sharper texture of the part of the source on screen, when a draw
    /// enlarged the whole texture past its pixels (`images::detail`).
    pub(super) detail: Option<DetailTexture>,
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
    /// footprint-downscale). NOT the native size: the texture is uploaded at
    /// ≈ the displayed footprint (stepped, capped at native + `MAX_IMAGE_UPLOAD_PX`),
    /// so a 4000px photo shown at 200px holds a ~256² texture, not ~48MB. This is
    /// the re-upload trigger: when the stepped target for THIS frame's footprint
    /// differs from `upload_px`, the texture is re-uploaded at the new (coarser /
    /// sharper) size; within a power-of-two band the target is constant ⇒ no
    /// re-upload. `(0, 0)` when no texture is resident.
    pub(super) upload_px: (i32, i32),
    /// The stepped upload size the most recent frame's footprint asked for. The
    /// resident texture may be LARGER (a zoom-out keeps it; see
    /// `resident_texture_serves`); VRAM pressure shrinks it back to this size.
    /// `(0, 0)` until a frame has sized the asset.
    pub(super) target_px: (u32, u32),
    /// Frame index this asset's GPU texture was last referenced by a visible
    /// node (the cold-asset LRU key).
    pub(super) last_used: u64,
    /// The source's native pixel size, set only on an EXPORT-local entry whose
    /// `cpu_source` was downsampled to the size the export draws it at. `None`
    /// means `cpu_source` is the native raster.
    pub(super) export_native_px: Option<(u32, u32)>,
}

/// A GPU texture of part of an image's source (`images::detail`).
pub(crate) struct DetailTexture {
    pub(super) image: Image,
    /// The part of the source it holds, in native source pixels.
    pub(super) region: skia_safe::Rect,
    /// Its texels per source pixel.
    pub(super) texels_per_source_px: f32,
}

impl DetailTexture {
    pub(super) fn bytes(&self) -> usize {
        (self.image.width() as usize) * (self.image.height() as usize) * 4
    }
}

impl AssetEntry {
    pub(super) fn new(registration: Arc<AssetRegistration>, cpu_source: Option<Image>) -> Self {
        Self {
            registration,
            native_px: cpu_source.as_ref().map_or((0, 0), |image| {
                (image.width() as u32, image.height() as u32)
            }),
            cpu_source,
            cpu_levels: Vec::new(),
            detail: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            target_px: (0, 0),
            last_used: 0,
            export_native_px: None,
        }
    }

    /// Replace the decoded source; its halvings go with the old one.
    pub(super) fn set_cpu_source(&mut self, source: Option<Image>) {
        if let Some(image) = &source {
            self.native_px = (image.width() as u32, image.height() as u32);
        }
        self.cpu_source = source;
        self.cpu_levels.clear();
    }

    /// The source's native pixel size, `None` until a preparation decoded it.
    pub(super) fn native(&self) -> Option<(u32, u32)> {
        (self.native_px != (0, 0)).then_some(self.native_px)
    }

    /// Keep `chain`, the halvings of `cpu_source` a resample went through,
    /// when it reaches further than the ones kept.
    pub(super) fn keep_levels(&mut self, chain: Vec<Image>) {
        if self.cpu_source.is_some() && chain.len() > self.cpu_levels.len() {
            self.cpu_levels = chain;
        }
    }

    pub(super) fn is_encoded(&self) -> bool {
        self.registration.is_encoded()
    }
}

/// The per-asset device footprint accumulated across this frame's referencing
/// visible nodes (8e.1 gated mipmaps + 8e.2 footprint-downscale). See
/// `AssetFootprint`'s doc for why this carries BOTH a MAX (upload sizing) and a
/// MIN (mipmap gate: FIX #6) rollup, not a single `(w, h)` pair.
type AssetFootprints = std::collections::HashMap<u32, AssetFootprint>;

/// Estimated CPU bytes a resident `cpu_source` holds: `w × h × 4`. For the RGBA
/// path this is exact (a real raster); for the encoded path `cpu_source` is a
/// lazy image whose decoded plane materializes in Skia's CPU cache while in use:
/// `w × h × 4` is the honest upper bound either way.
fn cpu_source_bytes_est(entry: &AssetEntry) -> usize {
    entry
        .cpu_source
        .iter()
        .chain(&entry.cpu_levels)
        .map(|img| (img.width() as usize) * (img.height() as usize) * 4)
        .sum()
}

/// FIX #17: enforce the CPU-side asset budget. Closes the audit's confirmed
/// unbounded-growth finding: `unregister_asset` has no production caller, so
/// without a cap every decoded raster of the session accumulates on the wasm
/// heap forever. POLICY (the minimal mechanism that closes the unboundedness):
///
///   * EVICTABLE, the decoded raster (`cpu_source`) of an ENCODED-path entry
///     is a CACHE: it re-derives from the registration bytes via
///     `raster_prep::decode` on the next upload need. Over budget → dropped
///     LRU-oldest (`last_used`) first. The cost of coming back is one re-decode
///     stall: a conscious trade, consistent with the crate's C.5 stance.
///   * NEVER EVICTED, an RGBA-path entry's `cpu_source`: the raster was
///     handed over ready; it is the ONLY pixel source on this side and there
///     is NO re-push path, so dropping it would be PERMANENT data loss (the
///     node would placeholder forever). It is counted in the separately-reported
///     pinned share (`cpu_asset_bytes`), never against the enforced budget.
///   * NOT CAPPED, the immutable registration source is DOCUMENT data, not cache:
///     it cannot be re-derived on this side, so it is bounded by the document's
///     images (same as the TS side holds), not by this budget.
///   * NO whole-`AssetEntry` sweep: an entry momentarily unreferenced by every
///     shape can be re-referenced by undo/redo; an RGBA entry swept then would
///     lose its only pixel source. Capping the cache LAYER (rasters) alone
///     closes the unbounded growth without that risk.
///   * THIS-FRAME PROTECTION: an entry referenced this frame (`last_used ==
///     frame`) is never a candidate (mirrors `evict_cold_images`' thrash
///     guard); if the this-frame working set alone exceeds the budget, the
///     floor is that warm set (the same scope the VRAM policy documents).
///
/// Returns the estimated bytes freed (0 on the under-budget common path, which
/// costs one O(assets) sum and no allocation).
#[cfg(not(feature = "blood"))]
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
            entry.set_cpu_source(None);
            evictable_total = evictable_total.saturating_sub(px);
            freed += px;
        }
    }
    freed
}

#[cfg(feature = "blood")]
pub(super) fn enforce_cpu_asset_budget(
    assets: &mut super::AssetStore,
    frame: u64,
    budget_bytes: usize,
) -> usize {
    use super::resources::blood_eviction::{self, Candidate};

    let total_bytes = assets
        .values()
        .filter(|entry| entry.is_encoded())
        .map(cpu_source_bytes_est)
        .sum::<usize>();
    if total_bytes <= budget_bytes {
        return 0;
    }
    let mut ids = Vec::new();
    let mut candidates = Vec::new();
    for (id, entry) in assets.iter().filter(|(_, entry)| {
        entry.is_encoded() && entry.cpu_source.is_some() && entry.last_used != frame
    }) {
        candidates.push(Candidate {
            index: ids.len(),
            order: entry.last_used,
            bytes: cpu_source_bytes_est(entry),
            eligible: true,
            expired: false,
        });
        ids.push(*id);
    }
    let mut freed = 0;
    for index in blood_eviction::trim(&candidates, total_bytes, budget_bytes, usize::MAX) {
        if let Some(entry) = assets.get_mut(&ids[index]) {
            entry.set_cpu_source(None);
            freed += candidates[index].bytes;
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
    pub(super) asset_id: u32,
    footprint: AssetFootprint,
    pub(super) animation_only: bool,
}

/// DECODE/UPLOAD PRE-PASS (C.5 + 8e.1). Walk the pool for VISIBLE `Kind::Image`
/// nodes, accumulate each referenced asset's largest device footprint, then for
/// each asset:
///   * HOT (`gpu_texture` resident) → re-apply the mipmap gate; if the downscale
///     decision flipped vs the resident texture's mode, re-upload from
///     `cpu_source` with the new mode (cheap: no decode). Paint sees the real image.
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
    super::resource_needs::prepare_resource_needs(
        state,
        clock,
        frame_start_ms + decode_deadline_ms,
    );
    state.resource_needs.uploads_pending = false;
    state.resource_needs.animation_uploads_pending = false;
    state.resource_needs.awaiting_uploads.clear();
    state.resource_needs.animation_images = state.animation_player.image_needs(
        &state.animation_clips,
        &state.viewport,
        state.lod_flags.show_labels,
        state.animation_frame_ms,
    );
    let factor = state.bake_viewport().factor();
    let mut footprints = AssetFootprints::new();
    let mut visible_assets = std::collections::HashSet::new();
    #[cfg(debug_assertions)]
    let footprint_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::Footprints,
    );
    for need in &state.resource_needs.images {
        if need.visible {
            visible_assets.insert(need.asset);
        }
        // The native size: the decoded one once known (oriented, as drawn;
        // the canvas may hold no source), else the encoded header's, so a
        // first decode is prepared for the fit-aware footprint too.
        let native = state.assets.get(&need.asset).and_then(|entry| {
            entry
                .native()
                .or_else(|| entry.registration.pixel_dimensions())
                .map(|(w, h)| (w as f32, h as f32))
        });
        let (dw, dh) = if let Some((native_w, native_h)) = native {
            fit_device_footprint(
                need.fit,
                need.width,
                need.height,
                native_w,
                native_h,
                factor,
            )
        } else {
            (need.width * factor, need.height * factor)
        };
        footprints.entry(need.asset).or_default().accumulate(dw, dh);
    }

    let scene_assets: std::collections::HashSet<_> = footprints.keys().copied().collect();
    for (&id, &(w, h)) in &state.resource_needs.animation_images {
        visible_assets.insert(id);
        let footprint = footprints.entry(id).or_default();
        footprint.accumulate(w as f32, h as f32);
        footprint.atlas = true;
    }
    // Protect the whole visible set before the upload deadline can stop its tail.
    for id in &visible_assets {
        if let Some(entry) = state.assets.get_mut(id) {
            entry.last_used = state.frame_counter;
        }
    }
    #[cfg(debug_assertions)]
    drop(footprint_scope);
    let frame = state.frame_counter;
    let mut deferred: Vec<DeferredDecode> = Vec::new();
    // Every actual upload changes the representation sampled by cached users,
    // including a resident texture replaced at a new size or mip mode. Invalidate
    // through the shared resource-user owner before this frame takes dirty tiles.
    let mut newly_uploaded: Vec<(u32, ResourceChange)> = Vec::new();
    // LEVER 3 budget: how many (re)uploads this pre-paint pass may still do. The
    // post-paint upgrade shares the SAME frame budget (read live via the metric),
    // so a frame with N first-decodes + M re-uploads never exceeds the cap total.
    {
        let RenderState {
            assets,
            ctx,
            raster_prep,
            admission,
            ..
        } = state;
        let upload_start_count = crate::metrics::image_uploads_this_frame();
        // An upload is one atomic GPU copy: admit it only while it is predicted
        // to end inside the slice, and not at all on a frame that owes tiles.
        let upload_allowance =
            |clock_ms: f64, admission: &super::frame_admission::FrameAdmission, bytes: f64| {
                let uploads = crate::metrics::image_uploads_this_frame();
                let started = uploads.saturating_sub(upload_start_count);
                if admission.admit_upload(
                    started,
                    clock_ms - frame_start_ms,
                    decode_deadline_ms,
                    bytes,
                ) && image_upload_fits(bytes)
                {
                    1
                } else {
                    0
                }
            };
        // UPLOAD ORDER: VISIBLE FIRST, then DETERMINISTIC (asset id). The
        // footprints map iterates in arbitrary HashMap order, so under the
        // per-frame upload budget (`MAX_IMAGE_UPLOAD_BYTES_PER_FRAME`) an ON-SCREEN
        // asset could lose its slot to an interest-ring PREFETCH: the user
        // watches a placeholder while the budget warms an off-screen neighbor
        // (and the same nondeterminism made the forced-eviction re-upload probe
        // flaky). Visible assets take the budget + the decode deadline first;
        // the ring fills with whatever remains, and equal-class order is by id
        // so a re-run reproduces.
        let ordered: Vec<(u32, AssetFootprint)> = footprints.into_iter().collect();
        let mut upload = |(asset_id, footprint): (u32, AssetFootprint)| {
            let animation_only = !scene_assets.contains(&asset_id);
            // S1 DEADLINE: once the decode pass has spent its slice of the frame
            // budget, STOP; the remaining footprints are retried next frame (they
            // re-derive every call, so decode is naturally resumable). Checked
            // BETWEEN uploads, so a single in-flight (atomic, non-divisible) GPU
            // upload overshoots by at most one, never the old whole-batch 90ms.
            let Some(entry) = assets.get_mut(&asset_id) else {
                return;
            };
            if clock.now_ms() - frame_start_ms >= decode_deadline_ms {
                if animation_only {
                    state.resource_needs.animation_uploads_pending = true;
                } else {
                    state.resource_needs.uploads_pending = true;
                    state.resource_needs.awaiting_uploads.insert(asset_id);
                }
                return;
            }
            // LRU stamp: this asset is referenced this frame. Stamped whether or not
            // the upload succeeds, so a decode-failing / deferred asset isn't treated
            // as "coldest" and starved (it's retried regardless). This-frame stamp ALSO
            // protects it from cold-image eviction (Lever 2), so a deferred upload's
            // existing texture is never dropped out from under it.
            entry.last_used = frame;

            // Already-decoded paths (hot or evicted-with-source) → resolve now: the
            // gate decision is known (native size in hand) and any re-upload is cheap.
            if entry.cpu_source.is_some() || entry.gpu_texture.is_some() {
                // Over budget → leave this asset's texture as-is for this frame (stale
                // blit or placeholder); it's still referenced next frame, so it retries
                // then. The timeslice spreads a big batch across frames (no 2.5s freeze).
                let upload_started = std::cell::Cell::new(None);
                let budget = |bytes| {
                    let now = clock.now_ms();
                    upload_started.set(Some(now));
                    upload_allowance(now, admission, bytes)
                };
                let change = upload_change(entry);
                match ensure_asset_uploaded(entry, ctx, raster_prep, asset_id, footprint, budget) {
                    UploadOutcome::Uploaded => {
                        if let Some(start) = upload_started.get() {
                            admission
                                .upload
                                .observe(clock.now_ms() - start, uploaded_bytes(entry));
                        }
                        newly_uploaded.push((asset_id, change))
                    }
                    // A resident old texture supplies coverage, but its required
                    // replacement must still keep the render loop awake.
                    UploadOutcome::Deferred => {
                        if animation_only {
                            state.resource_needs.animation_uploads_pending = true;
                        } else {
                            state.resource_needs.uploads_pending = true;
                            state.resource_needs.awaiting_uploads.insert(asset_id);
                        }
                    }
                    UploadOutcome::Skipped => {}
                }
                return;
            }
            // A first decode the preparation pool has finished lands now: taking
            // it is an upload, not a decode, so its users repaint this frame.
            if raster_prep.finished(asset_id, &entry.registration) {
                let upload_started = std::cell::Cell::new(None);
                let budget = |bytes| {
                    let now = clock.now_ms();
                    upload_started.set(Some(now));
                    upload_allowance(now, admission, bytes)
                };
                let change = upload_change(entry);
                match ensure_asset_uploaded(entry, ctx, raster_prep, asset_id, footprint, budget) {
                    UploadOutcome::Uploaded => {
                        if let Some(start) = upload_started.get() {
                            admission
                                .upload
                                .observe(clock.now_ms() - start, uploaded_bytes(entry));
                        }
                        newly_uploaded.push((asset_id, change));
                        return;
                    }
                    UploadOutcome::Skipped => return,
                    UploadOutcome::Deferred => {}
                }
            }
            // First-decode path → DEFER past paint (placeholder this frame, pop
            // once prepared).
            if !animation_only {
                state.resource_needs.awaiting_uploads.insert(asset_id);
            }
            deferred.push(DeferredDecode {
                asset_id,
                footprint,
                animation_only,
            });
        };
        #[cfg(feature = "blood")]
        {
            let mut priorities: Vec<_> = ordered
                .iter()
                .enumerate()
                .map(|(index, &(id, _))| DiscoveryAssetPriority {
                    id,
                    visible: visible_assets.contains(&id),
                    index,
                })
                .collect();
            super::resources::discovery_host::index_queue(
                |index| upload(ordered[index]),
                |handle| {
                    crate::blood::checked(|| unsafe {
                        crystal_discovery_uploads(handle, priorities.as_mut_ptr(), priorities.len())
                    });
                },
            );
        }
        #[cfg(not(feature = "blood"))]
        {
            let mut ordered = ordered;
            ordered.sort_by_key(|&(id, _)| (!visible_assets.contains(&id), id));
            for candidate in ordered {
                upload(candidate);
            }
        }
    }

    for (asset_id, change) in newly_uploaded {
        super::resource_needs::invalidate_resource_users(state, asset_id, change);
    }
    deferred
}

#[cfg(feature = "blood")]
#[repr(C)]
struct DiscoveryAssetPriority {
    id: u32,
    visible: bool,
    index: usize,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_discovery_uploads(host: usize, priorities: *mut DiscoveryAssetPriority, len: usize);
}

/// What an upload into `entry` changes for its users: a resident texture is
/// replaced by the same picture at another size, anything else replaces the
/// placeholder.
fn upload_change(entry: &AssetEntry) -> ResourceChange {
    if entry.gpu_texture.is_some() {
        ResourceChange::Resolution
    } else {
        ResourceChange::Content
    }
}

/// What the resident texture of `entry` copied to the GPU.
fn uploaded_bytes(entry: &AssetEntry) -> f64 {
    super::raster::texture_bytes(
        (
            entry.upload_px.0.max(0) as u32,
            entry.upload_px.1.max(0) as u32,
        ),
        entry.mipmapped,
    )
}

/// FIX #22: S1 BUDGET for the post-paint upgrade loop. Whether the loop should
/// STOP before processing deferred item `i`: the DECODE this loop performs
/// (`Image::from_encoded`, 60–326 ms per the module doc) is the expensive part,
/// and pre-fix it ran UNCONDITIONALLY for every entry in `deferred`; a
/// first-open batch of N never-decoded images blocked the render thread for
/// N × 60–326 ms, violating the crate's own "budget every unbounded pass" rule
/// (the pre-pass right above already honors it).
///
/// The FIRST item (`i == 0`) always proceeds: a frame with deferred work
/// always makes SOME progress, even if an earlier pass this frame (pre-pass
/// decode, tile paint) already spent the whole shared budget; mirrors the
/// progress guarantee `run_frame` / `run_reindex` give their own batches.
/// Every item after that is gated on the SAME shared per-frame deadline
/// (`frame_start_ms` + `budget_ms`) the rest of `render()` uses.
///
/// No separate continuation cursor is needed: `decode_referenced_assets`
/// re-derives `deferred` fresh every call, and an asset still lacking BOTH
/// `cpu_source` and `gpu_texture` is re-queued automatically, so a tail
/// stopped early here is naturally retried next frame (mirrors the pre-pass's
/// own resumability, documented on `decode_referenced_assets`).
#[cfg(any(not(feature = "blood"), test))]
fn upgrade_budget_exhausted(
    i: usize,
    clock: &impl Clock,
    frame_start_ms: f64,
    budget_ms: f64,
) -> bool {
    #[cfg(not(feature = "blood"))]
    {
        i > 0 && clock.now_ms() - frame_start_ms >= budget_ms
    }
    #[cfg(feature = "blood")]
    {
        if i == 0 {
            return false;
        }
        unsafe extern "C" {
            fn crystal_resource_upgrade_exhausted(
                now_ms: f64,
                start_ms: f64,
                budget_ms: f64,
            ) -> bool;
        }
        let now = clock.now_ms();
        crate::blood::checked(|| unsafe {
            crystal_resource_upgrade_exhausted(now, frame_start_ms, budget_ms)
        })
    }
}

/// POST-PAINT UPGRADE (8e.1 placeholder-then-upgrade). For each asset whose first
/// decode `decode_referenced_assets` deferred past this frame's paint: decode +
/// upload it (applying the mipmap gate against the now-known native size), then
/// DIRTY every tile its referencing nodes occupy so the next frame re-bakes those
/// tiles with the real image, a POP, not a stall. The placeholder the paint drew
/// this frame is already submitted to the screen, so the expensive `from_encoded`
/// runs OFF the visible frame's critical path (web: on-thread, but after the
/// placeholder is shown; the decode cost lands between submit and the next rAF),
/// but it is still BOUNDED (FIX #22, `upgrade_budget_exhausted`): a heavy
/// first-open batch decodes a FEW assets per call, not the whole batch in one
/// block; the rest wait for the next `render()` call (naturally resumed, see
/// `upgrade_budget_exhausted`'s doc).
///
/// Returns `true` when the render-on-demand loop must stay awake for a follow-up
/// frame: either because an asset actually upgraded this call (got its GPU
/// texture + dirtied tiles, so the next frame must PAINT the upgrade, without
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
    #[cfg(feature = "blood")]
    {
        let host = DiscoveryUpgradeHost {
            state,
            deferred,
            clock,
        };
        super::resources::discovery_host::lend(host, |handle| {
            crate::blood::checked(|| unsafe {
                crystal_discovery_upgrades(handle, deferred.len(), frame_start_ms, budget_ms)
            })
        })
        .1
    }
    #[cfg(not(feature = "blood"))]
    upgrade_deferred_assets_rust(state, deferred, clock, frame_start_ms, budget_ms)
}

#[cfg(not(feature = "blood"))]
fn upgrade_deferred_assets_rust(
    state: &mut RenderState,
    deferred: &[DeferredDecode],
    clock: &impl Clock,
    frame_start_ms: f64,
    budget_ms: f64,
) -> bool {
    let mut upgraded = false;
    let mut processed_all = true;
    for (i, d) in deferred.iter().enumerate() {
        if upgrade_budget_exhausted(i, clock, frame_start_ms, budget_ms) {
            for pending in &deferred[i..] {
                if pending.animation_only {
                    state.resource_needs.animation_uploads_pending = true;
                } else {
                    processed_all = false;
                }
            }
            break;
        }
        match upgrade_one_asset(state, d) {
            UploadOutcome::Uploaded => {
                if d.animation_only {
                    state.resource_needs.animation_uploads_pending = true;
                } else {
                    upgraded = true;
                }
            }
            UploadOutcome::Deferred => {
                if d.animation_only {
                    state.resource_needs.animation_uploads_pending = true;
                } else {
                    processed_all = false;
                }
            }
            UploadOutcome::Skipped => {}
        }
    }
    upgraded || !processed_all
}

fn upgrade_one_asset(state: &mut RenderState, deferred: &DeferredDecode) -> UploadOutcome {
    let Some(entry) = state.assets.get_mut(&deferred.asset_id) else {
        return UploadOutcome::Skipped;
    };
    // Share the upload budget with the pass before paint.
    let remaining = |bytes| u32::from(image_upload_fits(bytes));
    let change = upload_change(entry);
    let outcome = ensure_asset_uploaded(
        entry,
        &mut state.ctx,
        &mut state.raster_prep,
        deferred.asset_id,
        deferred.footprint,
        remaining,
    );
    if outcome == UploadOutcome::Uploaded {
        super::resource_needs::invalidate_resource_users(state, deferred.asset_id, change);
    }
    outcome
}

#[cfg(feature = "blood")]
struct DiscoveryUpgradeHost<'a> {
    state: &'a mut RenderState,
    deferred: &'a [DeferredDecode],
    clock: &'a dyn Clock,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct DiscoveryUpgradeStep {
    animation: bool,
    outcome: u8,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_discovery_upgrades(host: usize, count: usize, start: f64, budget: f64) -> bool;
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_upgrade_now(handle: usize) -> f64 {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryUpgradeHost<'_>| {
            host.clock.now_ms()
        })
    }
    .unwrap_or(f64::INFINITY)
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_upgrade_one(
    handle: usize,
    index: usize,
    step: *mut DiscoveryUpgradeStep,
) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryUpgradeHost<'_>| {
            let item = &host.deferred[index];
            step.write(DiscoveryUpgradeStep {
                animation: item.animation_only,
                outcome: match upgrade_one_asset(host.state, item) {
                    UploadOutcome::Skipped => 0,
                    UploadOutcome::Uploaded => 1,
                    UploadOutcome::Deferred => 2,
                },
            });
        })
    }
    .is_some()
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_upgrade_animation(handle: usize, index: usize) -> bool {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryUpgradeHost<'_>| {
            host.deferred[index].animation_only
        })
    }
    .unwrap_or(false)
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_discovery_upgrade_mark_animation(handle: usize) {
    unsafe {
        super::resources::discovery_host::invoke(handle, |host: &mut DiscoveryUpgradeHost<'_>| {
            host.state.resource_needs.animation_uploads_pending = true;
        })
    };
}

/// Wrap raw UNPREMULTIPLIED RGBA8888 pixels into a CPU-backed raster `Image`
/// WITHOUT decoding (the off-thread-decode upload path). `w`/`h` are the pixel
/// dimensions; `rgba` must hold exactly `w * h * 4` bytes (row-major, top-left
/// origin): a mismatch or a zero dimension returns `None` (the node keeps its
/// placeholder, same as a malformed encoded asset). `make_non_texture_image`
/// ensures the result is CPU-resident (survives a GPU-texture eviction; the
/// re-upload reads from it), matching the encoded path's `cpu_source` contract.
/// This is the ONLY pixel ingress that bypasses `Image::from_encoded`: the
/// whole point of the off-thread-decode change.
pub(super) fn raster_from_rgba(rgba: &[u8], w: u32, h: u32) -> Option<Image> {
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
    pub fn register_asset(&mut self, id: u32, bytes: Vec<u8>) {
        let registration = Arc::new(AssetRegistration::encoded(bytes));
        super::resource_needs::invalidate_resource_users(
            self,
            id,
            super::resource_needs::ResourceChange::Content,
        );
        self.raster_prep.forget(id);
        self.assets.register(id, registration, None);
    }

    /// Register an image asset's ALREADY-DECODED raw RGBA8888 pixels, for a
    /// caller that holds pixels rather than encoded bytes (a scene mirror
    /// replaying what it recorded). The tightly-packed, UNPREMULTIPLIED pixels
    /// are wrapped into a CPU-backed raster `Image` (`images::raster_from_data`:
    /// a no-decode pixel wrap) and seated straight into `cpu_source`, so the
    /// render pre-pass never decodes this asset. The raw source pixels remain
    /// in the immutable registration so a pinned export never depends on
    /// mutable cache residency.
    ///
    /// `w`/`h` are the pixel dimensions; `rgba.len()` must be `w * h * 4`
    /// (UNPREMULTIPLIED, row-major, top-left origin) or the wrap fails and the
    /// node keeps its placeholder. A re-register REPLACES the entry (drops the old
    /// GPU texture; the next paint re-uploads from the new raster).
    pub fn register_asset_rgba(&mut self, id: u32, rgba: Vec<u8>, w: u32, h: u32) {
        let cpu_source = raster_from_rgba(&rgba, w, h);
        let registration = Arc::new(AssetRegistration::rgba(rgba, w, h));
        super::resource_needs::invalidate_resource_users(
            self,
            id,
            super::resource_needs::ResourceChange::Content,
        );
        self.raster_prep.forget(id);
        self.assets.register(id, registration, cpu_source);
    }

    /// Block until no image preparation is running (bounded by `timeout`).
    pub(crate) fn wait_for_image_preparation(&mut self, timeout: std::time::Duration) -> bool {
        self.raster_prep.wait_idle(timeout)
    }

    /// Drop a registered image asset (frees its bytes + any cached decode). A
    /// node still referencing the id paints the gray placeholder on the next frame.
    /// No-op for an unknown id.
    pub fn unregister_asset(&mut self, id: u32) {
        super::resource_needs::invalidate_resource_users(
            self,
            id,
            super::resource_needs::ResourceChange::Content,
        );
        self.raster_prep.forget(id);
        self.assets.remove(id);
    }

    /// TEST PROBE (phase 8b.2): the number of image assets whose GPU texture is
    /// currently resident (`gpu_texture.is_some()`). The forced-eviction test
    /// asserts this drops after a cold-image eviction and recovers (re-upload)
    /// when the asset is referenced again.
    pub fn resident_image_textures(&self) -> usize {
        self.assets
            .values()
            .filter(|e| e.gpu_texture.is_some())
            .count()
    }

    /// TEST PROBE: whether asset `id` holds an image detail
    /// (`render::images::detail`).
    pub fn asset_has_detail(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.detail.is_some())
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` has a resident GPU texture.
    pub fn asset_texture_resident(&self, id: u32) -> bool {
        self.assets
            .get(&id)
            .is_some_and(|e| e.gpu_texture.is_some())
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` retains its decoded CPU source
    /// (kept across a GPU-texture eviction so re-upload skips the decode).
    pub fn asset_cpu_source_retained(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.cpu_source.is_some())
    }

    /// CPU-side asset memory report (FIX #17): `(evictable_est, rgba_pinned_est)`
    /// in estimated bytes. `evictable_est` is the encoded-path decoded-raster
    /// share the CPU budget governs (`enforce_cpu_asset_budget`); `rgba_pinned_est`
    /// is the RGBA-path share that is NEVER evicted. Those rasters are the only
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
    /// texture was UPLOADED at; `(0, 0)` when no texture is resident. The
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
    /// source; `(0, 0)` when not yet decoded. Used to assert the uploaded texture
    /// (`asset_upload_px`) is SMALLER than the native source (Lever 1).
    pub fn asset_native_px(&self, id: u32) -> (i32, i32) {
        self.assets
            .get(&id)
            .and_then(AssetEntry::native)
            .map(|(w, h)| (w as i32, h as i32))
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
    /// those exact pixels: no decode involved, the bytes ARE the raster. This is
    /// the "produces a paintable image" assertion the task asks for.
    #[test]
    fn raster_from_rgba_wraps_raw_pixels_into_a_paintable_image() {
        // 4×4 opaque green, raw RGBA (what TS hands over after off-thread decode).
        let rgba = solid_rgba(4, 4, 0, 200, 0, 255);
        let img = raster_from_rgba(&rgba, 4, 4).expect("valid RGBA wraps");
        assert_eq!(img.width(), 4);
        assert_eq!(img.height(), 4);

        // Paint it into a surface and read a pixel back: the green must survive
        // the wrap intact (proving the pixels, not a decode, drive the image).
        let mut surface = surfaces::raster_n32_premul((4, 4)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        let mut paint = Paint::default();
        paint.set_anti_alias(false);
        surface
            .canvas()
            .draw_image_rect(&img, None, Rect::from_wh(4.0, 4.0), &paint);
        let snap = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(snap.read_pixels(
            &info,
            &mut px,
            4,
            (2, 2),
            skia_safe::image::CachingHint::Allow
        ));
        assert!(
            px[1] > 180 && px[0] < 40 && px[2] < 40,
            "green survives the wrap, got {px:?}"
        );
    }

    /// Strict validation: a wrong-length buffer or a zero dimension returns `None`
    /// (the node keeps its placeholder, never a panic / garbage read).
    #[test]
    fn raster_from_rgba_rejects_malformed_input() {
        // One byte short of 2×2×4 = 16.
        assert!(
            raster_from_rgba(&[0u8; 15], 2, 2).is_none(),
            "short buffer rejected"
        );
        // One byte long.
        assert!(
            raster_from_rgba(&[0u8; 17], 2, 2).is_none(),
            "over-long buffer rejected"
        );
        // Zero dimensions.
        assert!(raster_from_rgba(&[], 0, 4).is_none(), "zero width rejected");
        assert!(
            raster_from_rgba(&[], 4, 0).is_none(),
            "zero height rejected"
        );
    }

    /// THE decode-bypass proof: an `AssetEntry` built the way `register_asset_rgba`
    /// builds it carries `cpu_source = Some(..)` and EMPTY `bytes`. Because
    /// `ensure_asset_uploaded` decodes ONLY when `cpu_source.is_none()` (the sole
    /// `Image::from_encoded` / `bump_image_decodes` site), an RGBA asset can never
    /// reach that branch: its `decodeUs` is 0. We assert the precondition that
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
            native_px: (0, 0),
            cpu_levels: Vec::new(),
            detail: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            target_px: (0, 0),
            last_used: 0,
            export_native_px: None,
        };
        // cpu_source present → the `from_encoded` decode branch is unreachable.
        assert!(
            entry.cpu_source.is_some(),
            "RGBA asset must arrive pre-decoded (cpu_source populated)"
        );
        // The encoded bytes are NOT carried: the encoded source stays in TS.
        assert!(
            entry.registration.encoded_bytes().is_none(),
            "RGBA path carries no encoded bytes"
        );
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
    //! LEAST one deferred asset per call (progress guarantee: a frame with
    //! deferred work is never fully starved) but must STOP once the shared
    //! per-frame deadline is spent, leaving the rest for the next call.

    use super::upgrade_budget_exhausted;
    use crate::render::{test_fixtures::FakeClock, Clock};

    #[test]
    fn first_item_always_proceeds_even_with_zero_budget() {
        // i == 0 short-circuits the clock check entirely (the `&&`'s left side
        // is false): a frame with deferred work always attempts the first
        // item, regardless of how spent the shared budget already is.
        let clock = FakeClock::new(1_000_000.0);
        let frame_start_ms = clock.now_ms();
        assert!(
            !upgrade_budget_exhausted(0, &clock, frame_start_ms, 0.0),
            "index 0 is never gated: the progress guarantee"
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
        // but item 5 must ALSO stop (not resume): the gate doesn't reset once
        // tripped within one call.
        let clock = FakeClock::new(2.0);
        let frame_start_ms = clock.now_ms();
        assert!(upgrade_budget_exhausted(1, &clock, frame_start_ms, 1.0));
        assert!(upgrade_budget_exhausted(5, &clock, frame_start_ms, 1.0));
    }
}

#[cfg(test)]
mod cpu_budget_tests {
    //! FIX #17: pure (non-GPU) coverage for the CPU-side asset budget
    //! (`enforce_cpu_asset_budget`). The policy under test: encoded-path decoded
    //! rasters are a budgeted LRU cache (droppable: they re-derive from `bytes`
    //! via re-decode), RGBA-path rasters are NEVER dropped (only pixel source, no
    //! re-push path, dropping = permanent data loss), and `bytes` always stays.

    use super::super::raster_prep::decode;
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

    /// An ENCODED-path entry (non-empty `bytes`, decoded raster resident): the
    /// budget's evictable shape. `bytes` is a dummy marker for the tests that
    /// never re-decode; the re-decode test builds a REAL PNG instead.
    fn encoded_entry(px: u32, last_used: u64) -> AssetEntry {
        AssetEntry {
            registration: Arc::new(AssetRegistration::encoded(vec![0xAB; 16])),
            cpu_source: raster_from_rgba(&solid_rgba(px, px), px, px),
            native_px: (0, 0),
            cpu_levels: Vec::new(),
            detail: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            target_px: (0, 0),
            last_used,
            export_native_px: None,
        }
    }

    /// An RGBA-path entry (EMPTY `bytes`): the unevictable shape.
    fn rgba_entry(px: u32, last_used: u64) -> AssetEntry {
        AssetEntry {
            registration: Arc::new(AssetRegistration::rgba(solid_rgba(px, px), px, px)),
            cpu_source: raster_from_rgba(&solid_rgba(px, px), px, px),
            native_px: (0, 0),
            cpu_levels: Vec::new(),
            detail: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            target_px: (0, 0),
            last_used,
            export_native_px: None,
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
        assert_eq!(
            freed,
            2 * ENTRY_BYTES,
            "exactly the over-budget share freed"
        );
        assert!(assets[&1].cpu_source.is_none(), "oldest raster dropped");
        assert!(
            assets[&2].cpu_source.is_none(),
            "second-oldest raster dropped"
        );
        assert!(assets[&3].cpu_source.is_some(), "newer raster kept");
        assert!(assets[&4].cpu_source.is_some(), "newest raster kept");
        for id in 1..=4u32 {
            assert!(
                assets[&id].registration.encoded_bytes().is_some(),
                "encoded bytes always stay (id {id})"
            );
        }
    }

    #[test]
    fn under_budget_is_a_no_op() {
        let mut assets = AssetStore::new();
        assets.insert(1, encoded_entry(PX, 1));
        let freed = enforce_cpu_asset_budget(&mut assets, 100, 4 * ENTRY_BYTES);
        assert_eq!(freed, 0);
        assert!(
            assets[&1].cpu_source.is_some(),
            "under budget → nothing dropped"
        );
    }

    #[test]
    fn rgba_rasters_are_never_dropped_even_at_zero_budget() {
        // An RGBA raster is the ONLY pixel source (no re-push path), even a
        // zero budget must not touch it; it doesn't count against the budget at
        // all (the evictable total is encoded-path only, so enforce no-ops here).
        let mut assets = AssetStore::new();
        assets.insert(1, rgba_entry(PX, 1));
        let freed = enforce_cpu_asset_budget(&mut assets, 100, 0);
        assert_eq!(freed, 0);
        assert!(
            assets[&1].cpu_source.is_some(),
            "the RGBA-path raster is permanent: dropping it would be data loss"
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
        // dropped by the budget → `raster_prep::decode` re-materializes it from
        // `bytes` (one re-decode: the documented recovery cost).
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
            native_px: (0, 0),
            cpu_levels: Vec::new(),
            detail: None,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            target_px: (0, 0),
            last_used: 1,
            export_native_px: None,
        };
        // Materialize once (the "first decode"), then budget-drop it.
        entry.set_cpu_source(decode(&entry.registration));
        assert!(entry.cpu_source.is_some(), "valid PNG decodes");
        assets.insert(1, entry);
        enforce_cpu_asset_budget(&mut assets, 100, 0);
        let entry = assets.get_mut(&1).expect("entry");
        assert!(entry.cpu_source.is_none(), "budget dropped the raster");
        assert!(
            entry.registration.encoded_bytes().is_some(),
            "the encoded source survived the drop"
        );

        entry.set_cpu_source(decode(&entry.registration));
        let img = entry.cpu_source.as_ref().expect("raster");
        assert_eq!(
            (img.width(), img.height()),
            (8, 8),
            "the re-decoded raster is intact"
        );
    }
}
