use skia_safe::{AlphaType, ColorType, Data, Image, ImageInfo};
use crate::render::Clock;
use super::{MAX_IMAGE_UPLOADS_PER_FRAME, RenderState};
use super::raster::ensure_asset_uploaded;
use super::snapshot_variants::node_overlaps_range;
use super::tile_space::visible_interest_rects;
use super::tiles::update_subtree_tiles;

/// One registered image asset. THREE layers, finest-to-coarsest cost to rebuild:
///   * `bytes` — the encoded PNG/JPEG (copied off the wasm heap at
///     `register_asset`). The original source; only `from_encoded` (a DECODE)
///     reconstructs the raster from it. EMPTY for an asset registered via the
///     OFF-THREAD-DECODE path (`register_asset_rgba`): the decode already
///     happened in TS (browser `createImageBitmap` off the render thread), so
///     the raster is handed over ready and `bytes` carries nothing to decode.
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
pub(super) struct AssetEntry {
    pub(super) bytes: Vec<u8>,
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


/// The per-asset device footprint accumulated across this frame's referencing
/// visible nodes (8e.1 gated mipmaps): `(max_device_w, max_device_h)`. The LARGEST
/// on-screen draw size decides the mipmap gate — if even the biggest footprint is
/// below the asset's native pixel size, EVERY referencing node downscales it, so it
/// wants mipmaps; if the biggest is at/above native, the asset is drawn ≥1:1 by at
/// least that node and a mip chain would be wasted (the "prefer mip iff ANY node
/// downscales" rule reduces to "max footprint < native").
type AssetFootprints = std::collections::HashMap<u32, (f32, f32)>;


/// An asset whose FIRST decode was deferred past this frame's paint (8e.1
/// placeholder-then-upgrade): the gate wants its real pixels but it wasn't
/// decoded yet, so the paint drew the gray placeholder. Carries the device
/// footprint captured this frame so the post-paint decode can apply the mipmap
/// gate against the just-learned native size.
pub(super) struct DeferredDecode {
    asset_id: u32,
    /// Largest device footprint across this frame's referencing visible nodes.
    device_w: f32,
    device_h: f32,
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
    let (_visible, interest) = visible_interest_rects(&bake_vp);
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    let mut footprints: AssetFootprints = AssetFootprints::new();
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
        // The node's device footprint = its world box size × the bake factor
        // (`scale × dpr`). The visible node's draw size in device pixels — what
        // the mipmap gate compares against the asset's native pixel size.
        let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) else {
            continue;
        };
        let factor = scale * dpr;
        let (dw, dh) = (aabb.w * factor, aabb.h * factor);
        let entry = footprints.entry(image_ref.asset_id).or_insert((0.0, 0.0));
        entry.0 = entry.0.max(dw);
        entry.1 = entry.1.max(dh);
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
        for (asset_id, (device_w, device_h)) in footprints {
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
                ensure_asset_uploaded(entry, ctx, device_w, device_h, remaining);
                // The texture just became available (the off-thread RGBA first upload,
                // or a post-eviction re-upload) → any cached tile of a referencing node
                // still shows the placeholder, so it must re-raster.
                if !had_texture && entry.gpu_texture.is_some() {
                    newly_uploaded.push(asset_id);
                }
                continue;
            }
            // First-decode path → DEFER past paint (placeholder this frame, pop next).
            deferred.push(DeferredDecode {
                asset_id,
                device_w,
                device_h,
            });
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


/// POST-PAINT UPGRADE (8e.1 placeholder-then-upgrade). For each asset whose first
/// decode `decode_referenced_assets` deferred past this frame's paint: decode +
/// upload it (applying the mipmap gate against the now-known native size), then
/// DIRTY every tile its referencing nodes occupy so the next frame re-bakes those
/// tiles with the real image — a POP, not a stall. The placeholder the paint drew
/// this frame is already submitted to the screen, so the expensive `from_encoded`
/// runs OFF the visible frame's critical path (web: on-thread, but after the
/// placeholder is shown; the decode cost lands between submit and the next rAF).
/// Returns `true` if any asset actually upgraded (got its GPU texture + dirtied
/// its referencing nodes' tiles) this frame — the caller forces the frame
/// `Partial` so the render-on-demand loop runs the follow-up frame that PAINTS the
/// upgrade. Without that, at REST the loop sleeps right after this post-submit
/// upload and the gray placeholder persists until the next interaction wakes it
/// (the "image placeholder / ghost that clears on a 1px pan" bug).
pub(super) fn upgrade_deferred_assets(state: &mut RenderState, deferred: &[DeferredDecode]) -> bool {
    if deferred.is_empty() {
        return false;
    }
    let mut upgraded = false;
    for d in deferred {
        let Some(entry) = state.assets.get_mut(&d.asset_id) else {
            continue;
        };
        // LEVER 3: share the frame's upload budget with the pre-paint pass — once
        // exhausted, the upload is deferred (placeholder persists, retried next
        // frame), spreading a big first-paint batch across frames.
        let remaining = MAX_IMAGE_UPLOADS_PER_FRAME
            .saturating_sub(crate::metrics::image_uploads_this_frame());
        ensure_asset_uploaded(entry, &mut state.ctx, d.device_w, d.device_h, remaining);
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
    upgraded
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
    pub fn register_asset(&mut self, id: u32, bytes: Vec<u8>) {
        self.assets.insert(
            id,
            AssetEntry {
                bytes,
                cpu_source: None,
                gpu_texture: None,
                mipmapped: false,
                upload_px: (0, 0),
                last_used: 0,
            },
        );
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
    /// uploads (`decodeUs` ≈ 0). `bytes` stays empty (the encoded source lives in
    /// TS, not here).
    ///
    /// `w`/`h` are the pixel dimensions; `rgba.len()` must be `w * h * 4`
    /// (UNPREMULTIPLIED, row-major, top-left origin) or the wrap fails and the
    /// node keeps its placeholder. A re-register REPLACES the entry (drops the old
    /// GPU texture; the next paint re-uploads from the new raster). The NATIVE
    /// (Metal) path has no `createImageBitmap`, so it keeps using `register_asset`
    /// + the Skia decode — this RGBA twin is the web fast path.
    pub fn register_asset_rgba(&mut self, id: u32, rgba: Vec<u8>, w: u32, h: u32) {
        let cpu_source = raster_from_rgba(&rgba, w, h);
        self.assets.insert(
            id,
            AssetEntry {
                // The encoded source lives in TS for the RGBA path — nothing to
                // decode here, so `bytes` is empty (a re-upload reads `cpu_source`).
                bytes: Vec::new(),
                cpu_source,
                gpu_texture: None,
                mipmapped: false,
                upload_px: (0, 0),
                last_used: 0,
            },
        );
    }

    /// Drop a registered image asset (frees its bytes + any cached decode). A
    /// node still referencing the id paints the gray placeholder on the next frame.
    /// No-op for an unknown id.
    pub fn unregister_asset(&mut self, id: u32) {
        self.assets.remove(&id);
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

    use super::{raster_from_rgba, AssetEntry};
    use skia_safe::{surfaces, Color, Paint, Rect};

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
        assert!(raster_from_rgba(&vec![0u8; 15], 2, 2).is_none(), "short buffer rejected");
        // One byte long.
        assert!(raster_from_rgba(&vec![0u8; 17], 2, 2).is_none(), "over-long buffer rejected");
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
            bytes: Vec::new(),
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
        assert!(entry.bytes.is_empty(), "RGBA path carries no encoded bytes");
        // The decode-or-defer decision in `decode_referenced_assets` keys off this
        // exact condition: `cpu_source.is_some() || gpu_texture.is_some()` →
        // resolve now (cheap upload), never defer/decode. Pin that it holds.
        assert!(
            entry.cpu_source.is_some() || entry.gpu_texture.is_some(),
            "RGBA asset resolves pre-paint (no deferred decode)"
        );
    }
}
