use super::assets::AssetEntry;
use super::raster_prep::{Prepared, RasterPrep, Target};
use super::resources::pinned_assets::AssetRegistration;
use crate::render::images::AssetFootprint;
use skia_safe::{gpu, Data, Image};

/// Upload a raster to the GPU at the requested mip mode (8e.1 gated mipmaps).
/// `want_mip` → `new_texture_image(Mipmapped::Yes)` (a mip chain — for downscaled
/// assets); else `Mipmapped::No` (plain — for at/above-native assets, −1/3 VRAM).
/// Falls back to a CPU mipmap build then the raw raster so a GPU-upload failure
/// still yields *a* texture (the gate degrades, never breaks). Returns the
/// uploaded image (or `None` on total failure).
/// Upload `raster` to a GPU texture at the requested mip mode, returning the
/// uploaded image AND whether a mip chain was ACTUALLY attached. The final
/// fallback path uploads the chainless raster as-is, so even with `want_mip` it
/// produces a NON-mipmapped texture — the returned bool reflects the real upload,
/// not the request, so the caller's `mipmapped` flag + VRAM estimate stay honest
/// (#1 M2). `(None, _)` only when every path failed (never, given the clone
/// fallback); `(Some(img), false)` = uploaded without mips.
pub(super) fn upload_raster(
    raster: &Image,
    ctx: &mut gpu::DirectContext,
    want_mip: bool,
) -> (Option<Image>, bool) {
    let mipmapped = if want_mip {
        gpu::Mipmapped::Yes
    } else {
        gpu::Mipmapped::No
    };
    // A raster without its mip chain (a web worker's result, a source uploaded
    // as is) gets the chain built on the GPU: upload the base level, then copy
    // it into a mipmapped texture, rather than building it on this thread.
    if want_mip && !raster.has_mipmaps() {
        if let Some(img) = raster
            .new_texture_image(ctx, gpu::Mipmapped::No)
            .and_then(|base| base.new_texture_image(ctx, gpu::Mipmapped::Yes))
        {
            return (Some(img), true);
        }
    }
    // GPU upload at the requested mode: mips are attached iff we asked for them.
    if let Some(img) = raster.new_texture_image(ctx, mipmapped) {
        return (Some(img), want_mip);
    }
    // CPU fallback only carries mips when we asked for them.
    if want_mip {
        if let Some(img) = raster.with_default_mipmaps() {
            return (Some(img), true);
        }
    }
    // Last resort: the chainless raster itself — NO mip chain, regardless of the
    // request. Report `false` so the flag/estimate don't claim mips that aren't there.
    (Some(raster.clone()), false)
}

/// Resize a CPU raster to `(target_w, target_h)` device pixels (8e.2
/// footprint-downscale). Returns `None` (so the caller falls back to uploading
/// the source as-is) when the target equals the source size OR the scale fails.
/// `make_scaled` retains the raster (CPU) domain, so the result is still a
/// non-texture image suitable for `upload_raster`. Linear sampling keeps the
/// downscaled texture clean before any mip chain is attached on upload.
fn resize_raster(src: &Image, target_w: u32, target_h: u32) -> Option<Image> {
    super::raster_prep::resize(src, target_w, target_h)
}

/// The stepped upload size this frame's `footprint` asks of a `native` source
/// (8e.2): ≈ the displayed footprint, never above native; an atlas keeps the
/// full source. `None` for a degenerate source.
pub(super) fn upload_target(
    footprint: AssetFootprint,
    native_w: u32,
    native_h: u32,
) -> Option<(u32, u32)> {
    if footprint.atlas {
        (native_w > 0 && native_h > 0).then_some((native_w, native_h))
    } else {
        crate::render::images::upload_target_dim(
            footprint.max_w,
            footprint.max_h,
            native_w,
            native_h,
        )
    }
}

/// `upload_target` plus the mip gate (FIX #6: the MIN footprint — any
/// referencing node downscaling — decides, not the MAX one that sizes it).
pub(super) fn upload_shape(
    footprint: AssetFootprint,
    native_w: u32,
    native_h: u32,
) -> Option<((u32, u32), bool)> {
    let size = upload_target(footprint, native_w, native_h)?;
    let mips = !footprint.atlas && footprint.wants_mipmaps(native_w as f32, native_h as f32);
    Some((size, mips))
}

/// Replace a resident texture LARGER than the asset's current target with one
/// at the target, when VRAM is short. A zoom-out keeps the larger texture
/// (`resident_texture_serves`); this is where the bytes it holds come back.
/// Returns the estimated bytes freed, `None` when the texture already fits or
/// has no CPU source to resample from.
pub(super) fn shrink_to_target(
    entry: &mut AssetEntry,
    ctx: &mut gpu::DirectContext,
) -> Option<usize> {
    let (target_w, target_h) = entry.target_px;
    let (upload_w, upload_h) = (
        entry.upload_px.0.max(0) as u32,
        entry.upload_px.1.max(0) as u32,
    );
    if entry.gpu_texture.is_none()
        || target_w == 0
        || target_h == 0
        || (upload_w <= target_w && upload_h <= target_h)
    {
        return None;
    }
    let src = entry.cpu_source.clone()?;
    let resized = resize_raster(&src, target_w, target_h);
    let upload_src = resized.as_ref().unwrap_or(&src);
    // The smaller texture still draws the footprint it was sized for, and a
    // second, smaller footprint is exactly why it had a mip chain.
    let (texture, mipped) = upload_raster(upload_src, ctx, entry.mipmapped);
    let texture = texture?;
    let bytes = |w: u32, h: u32, mip: bool| {
        let px = (w as usize) * (h as usize) * 4;
        if mip {
            px + px / 3
        } else {
            px
        }
    };
    let before = bytes(upload_w, upload_h, entry.mipmapped);
    let after = bytes(
        upload_src.width() as u32,
        upload_src.height() as u32,
        mipped,
    );
    entry.upload_px = (upload_src.width(), upload_src.height());
    entry.gpu_texture = Some(texture);
    entry.mipmapped = mipped;
    crate::metrics::bump_image_uploads(after as u64);
    Some(before.saturating_sub(after))
}

/// Ensure an asset's GPU texture is resident at the SIZE + mip mode this frame's
/// footprint wants (8e.2 footprint-downscale + 8e.1 gated mipmaps), decoding +
/// uploading the minimum work (phase 8b.2 keep-CPU-source contract).
/// `footprint` is the asset's device-footprint AGGREGATE across this frame's
/// referencing visible nodes (see `AssetFootprint`'s doc): `max_w`/`max_h` (the
/// LARGEST on-screen draw size) drives the upload SIZE below, `min_w`/`min_h`
/// (the SMALLEST) drives the MIPMAP GATE — FIX #6, a shared hero+thumbnail
/// asset must mip because the thumbnail downscales, even though the hero alone
/// wouldn't.
///
/// LEVER 1 (8e.2): the GPU texture is uploaded at the DISPLAYED FOOTPRINT, not
/// the native size — a 4000×3000 photo shown at 200px uploads a ~256² texture
/// (~0.25MB) instead of ~48MB. The footprint is STEPPED (`upload_target_dim` →
/// power-of-two ladder) so a continuous zoom re-uploads only on a band crossing,
/// capped at native (never upscale) and at `MAX_IMAGE_UPLOAD_PX`. `cpu_source`
/// keeps the FULL native raster so a zoom-in can re-derive a sharper texture.
///
///   * `gpu_texture` present AND its uploaded size + mip mode already match this
///     frame's target → nothing to do (the common steady-state — no re-upload).
///   * `gpu_texture` present but the target SIZE or mode changed (zoom crossed a
///     band, or the gate flipped) → re-upload from `cpu_source` resized to the
///     new target (cheap — no decode).
///   * `cpu_source` present, `gpu_texture` gone (an 8b.2 eviction) → RE-UPLOAD at
///     the target size from the retained raster. NO decode.
///   * neither present (first paint) → DECODE once (bumps the decode counter),
///     keep the FULL raster as `cpu_source`, then upload resized.
///
/// Decoding, resampling and the mip chain are prepared by `RasterPrep` — off the
/// render thread where the host has threads. A preparation not finished yet is
/// `Deferred` like an exhausted upload budget: the entry keeps what it shows.
///
/// A decode/upload failure leaves `gpu_texture` `None` and is retried next frame
/// (cheap; a malformed asset never decodes regardless).
///
/// LEVER 3 (8e.2 timeslice): `budget_remaining` caps the (re)upload work this
/// call may do. When this entry NEEDS a (re)upload (first paint, eviction
/// recovery, or a size/mode change) but `budget_remaining == 0`, the upload is
/// DEFERRED — the entry's texture state is left untouched (a stale-but-resident
/// texture keeps painting; a not-yet-resident one paints the placeholder) and
/// `UploadOutcome::Deferred` is returned so the caller retries it next frame.
/// A no-op (already resident at the right size) returns `Skipped` and costs no
/// budget. An actual upload returns `Uploaded` and bumps the frame counter.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum UploadOutcome {
    /// Already resident at the target size + mode — no work, no budget spent.
    Skipped,
    /// A (re)upload was performed this call (decode may or may not have run).
    Uploaded,
    /// A (re)upload was needed but the per-frame budget was exhausted — deferred.
    Deferred,
}

/// Materialize `cpu_source` from the encoded `bytes` — the ONLY
/// `Image::from_encoded` site in the crate (bumps the decode counter). `true`
/// when the raster is (now) resident; `false` when the bytes are malformed (the
/// caller keeps the placeholder and retries next frame). A no-op returning
/// `true` when already materialized. This is ALSO the RE-DECODE recovery path
/// for FIX #17: a `cpu_source` the CPU-asset budget dropped re-materializes
/// here on the next upload need — the conscious re-decode stall the budget's
/// policy comment documents (consistent with C.5).
pub(super) fn ensure_cpu_source(entry: &mut AssetEntry) -> bool {
    if entry.cpu_source.is_some() {
        return true;
    }
    crate::metrics::bump_image_decodes();
    let Some(bytes) = entry.encoded_bytes() else {
        return false;
    };
    let Some(decoded) = Image::from_encoded(Data::new_copy(bytes)) else {
        return false; // malformed — retried next frame
    };
    // The CPU-resident raster: a non-texture copy survives GPU eviction. Falls
    // back to the decoded image itself if the raster copy can't be made.
    let raster = decoded.make_non_texture_image(None).unwrap_or(decoded);
    entry.set_cpu_source(Some(raster));
    true
}

/// The raster an EXPORT paints `registration` with, sized `target` against the
/// registration's `header` dimensions (see `images::export_raster_target`), and
/// the source's decoded native size. `None` when the source does not decode.
///
/// Only what the export needs survives: a pixel registration is read in place
/// rather than copied, an encoded one is decoded and dropped, and either is
/// brought down to `target` by `raster_prep::downsample`, as the canvas does.
///
/// A decoder that applies an orientation the header did not state swaps the
/// axes; the target swaps with them.
pub(super) fn export_raster(
    registration: &AssetRegistration,
    header: (u32, u32),
    target: (u32, u32),
) -> Option<(Image, (u32, u32))> {
    if let Some((pixels, width, height)) = registration.rgba_source() {
        if (width, height) == target {
            let raster = super::assets::raster_from_rgba(pixels, width, height)?;
            return Some((raster, (width, height)));
        }
        let info = skia_safe::ImageInfo::new(
            (i32::try_from(width).ok()?, i32::try_from(height).ok()?),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let row_bytes = usize::try_from(width).ok()?.checked_mul(4)?;
        if pixels.len() != row_bytes.checked_mul(usize::try_from(height).ok()?)? {
            return None;
        }
        // SAFETY: `borrowed` and every image read from it are dropped before
        // this function returns; `downsample` returns only rasters that own
        // their pixels, so nothing outlives the `pixels` borrow.
        let borrowed = skia_safe::images::raster_from_data(
            &info,
            unsafe { Data::new_bytes(pixels) },
            row_bytes,
        )?;
        let raster = super::raster_prep::downsample(&borrowed, target)?;
        return Some((raster, (width, height)));
    }
    crate::metrics::bump_image_decodes();
    let decoded = super::raster_prep::decode(registration)?;
    let native = (decoded.width() as u32, decoded.height() as u32);
    let target = if native == header {
        target
    } else if native == (header.1, header.0) {
        (target.1, target.0)
    } else {
        crate::render::images::export_raster_target(
            (
                native.0 as f32 * target.0 as f32 / header.0.max(1) as f32,
                native.1 as f32 * target.1 as f32 / header.1.max(1) as f32,
            ),
            native,
        )?
    };
    if native == target {
        return Some((decoded, native));
    }
    let raster = super::raster_prep::downsample(&decoded, target)?;
    Some((raster, native))
}

/// Bytes a texture of `size` pixels occupies, its mip chain included.
pub(super) fn texture_bytes((w, h): (u32, u32), mipmapped: bool) -> f64 {
    let base = w as f64 * h as f64 * 4.0;
    if mipmapped {
        base * 4.0 / 3.0
    } else {
        base
    }
}

pub(super) fn ensure_asset_uploaded(
    entry: &mut AssetEntry,
    ctx: &mut gpu::DirectContext,
    prep: &mut RasterPrep,
    asset_id: u32,
    footprint: AssetFootprint,
    budget_remaining: impl FnOnce(f64) -> u32,
) -> UploadOutcome {
    // An unknown native size is a first decode. The decode runs on the
    // preparation pool, not here; until it lands the entry keeps its
    // placeholder (or stale texture). It is prepared together with the resample
    // this footprint wants. Where the pool keeps the decoded source itself (the
    // web worker) only the raster and the native size come back.
    let mut prepared = None;
    if entry.native().is_none() {
        if !entry.is_encoded() {
            return UploadOutcome::Skipped;
        }
        let registration = entry.registration.clone();
        match prep.request(
            asset_id,
            &registration,
            None,
            &[],
            Target::Footprint(footprint),
        ) {
            Prepared::Pending => return UploadOutcome::Deferred,
            Prepared::Failed => return UploadOutcome::Skipped, // malformed — placeholder until re-registered
            Prepared::Decoded(decoded) => {
                crate::metrics::bump_image_decodes();
                entry.set_cpu_source(Some(decoded));
            }
            Prepared::Ready {
                decoded,
                raster,
                levels,
                native,
            } => {
                if decoded.is_some() {
                    // A decode on this side (a web worker's stays with it).
                    crate::metrics::bump_image_decodes();
                    entry.set_cpu_source(decoded);
                } else if let Some(native) = native {
                    entry.native_px = native;
                }
                if entry.native().is_none() {
                    return UploadOutcome::Skipped;
                }
                entry.keep_levels(levels);
                prepared = Some(raster);
            }
        }
    }

    // Compute this frame's stepped upload target (the displayed footprint,
    // capped at native + MAX_IMAGE_UPLOAD_PX) and the mip gate against the
    // source's native pixel size.
    let Some((native_w, native_h)) = entry.native() else {
        return UploadOutcome::Skipped;
    };
    let Some(((target_w, target_h), want_mip)) = upload_shape(footprint, native_w, native_h) else {
        return UploadOutcome::Skipped; // degenerate 0px source — nothing to upload
    };
    entry.target_px = (target_w, target_h);

    // A hot texture that already serves the target → nothing to do (the
    // steady state: a pan never re-uploads; a settled zoom does — see
    // `resident_texture_serves`). A texture drawn below its size needs a mip
    // chain to sample down cleanly, so the plain one an at-native draw
    // uploaded is replaced once the footprint shrinks.
    if entry.gpu_texture.is_some()
        && crate::render::images::resident_texture_serves(
            (
                entry.upload_px.0.max(0) as u32,
                entry.upload_px.1.max(0) as u32,
            ),
            (target_w, target_h),
        )
        && (entry.mipmapped || !want_mip)
    {
        return UploadOutcome::Skipped;
    }

    // A (re)upload IS needed. The raster for it is resampled to the footprint
    // on the preparation pool, from the retained source's nearest halving (or,
    // without one here, from the source the pool decodes or keeps), so a
    // re-upload after eviction / a zoom / a mode flip never decodes or
    // resamples here. It is asked for before the upload budget, so the pool
    // prepares it while earlier uploads take this frame's budget. A raster
    // prepared with the decode above is already at this target.
    let src = entry.cpu_source.clone();
    let raster = match prepared {
        Some(raster) => raster,
        None if src.is_some() && (native_w, native_h) == (target_w, target_h) && !want_mip => None,
        None => {
            let registration = entry.registration.clone();
            let target = Target::Exact {
                size: (target_w, target_h),
                mips: want_mip,
            };
            match prep.request(
                asset_id,
                &registration,
                src.as_ref(),
                &entry.cpu_levels,
                target,
            ) {
                Prepared::Ready {
                    raster,
                    levels,
                    decoded,
                    ..
                } => {
                    if decoded.is_some() {
                        entry.set_cpu_source(decoded);
                    }
                    entry.keep_levels(levels);
                    raster
                }
                Prepared::Pending => return UploadOutcome::Deferred,
                // The source was decoded for another size: keep it, and resample
                // from it next frame rather than decode again.
                Prepared::Decoded(decoded) => {
                    entry.set_cpu_source(Some(decoded));
                    return UploadOutcome::Deferred;
                }
                Prepared::Failed => None,
            }
        }
    };
    let src = entry.cpu_source.clone();

    // LEVER 3: timeslice — defer when the per-frame upload budget is
    // exhausted, leaving the existing texture state untouched; the prepared
    // raster waits for the next frame. The budget is asked with the bytes
    // this upload copies, so the caller can predict what it costs
    // (`frame_admission`).
    if budget_remaining(texture_bytes((target_w, target_h), want_mip)) == 0 {
        if let Some(raster) = raster {
            prep.keep(
                asset_id,
                &entry.registration,
                raster,
                ((target_w, target_h), want_mip),
                Target::Exact {
                    size: (target_w, target_h),
                    mips: want_mip,
                },
            );
        }
        return UploadOutcome::Deferred;
    }
    let Some(upload_src) = raster.as_ref().or(src.as_ref()) else {
        return UploadOutcome::Skipped;
    };
    let (texture, mipped) = upload_raster(upload_src, ctx, want_mip);
    let uploaded = texture.is_some();
    entry.upload_px = if uploaded {
        (upload_src.width(), upload_src.height())
    } else {
        (0, 0)
    };
    entry.gpu_texture = texture;
    entry.mipmapped = mipped && uploaded;
    if uploaded {
        crate::metrics::bump_image_uploads(texture_bytes(
            (entry.upload_px.0 as u32, entry.upload_px.1 as u32),
            entry.mipmapped,
        ) as u64);
        UploadOutcome::Uploaded
    } else {
        // Upload failed (never, given the clone fallback) — treat as deferred so
        // the caller retries; no budget consumed for a non-upload.
        UploadOutcome::Deferred
    }
}

#[cfg(all(test, feature = "metal"))]
mod upload_tests_metal {
    use super::upload_raster;

    /// A raster without its mip chain (a web worker's answer) gets one built
    /// on the GPU, so a zoomed-out image still minifies through mips.
    #[test]
    fn a_raster_without_mips_is_uploaded_with_a_chain() {
        let (mut ctx, _) =
            crate::platform::metal::offscreen_pair(16, 16).expect("actual Metal required");
        let mut surface = skia_safe::surfaces::raster_n32_premul((64, 48)).expect("surface");
        surface
            .canvas()
            .clear(skia_safe::Color::from_rgb(10, 200, 30));
        let raster = surface.image_snapshot();
        assert!(!raster.has_mipmaps());
        let (uploaded, mipped) = upload_raster(&raster, &mut ctx, true);
        let uploaded = uploaded.expect("uploaded");
        assert!(mipped);
        assert!(uploaded.is_texture_backed());
        assert!(uploaded.has_mipmaps(), "the chain is attached");
        assert_eq!((uploaded.width(), uploaded.height()), (64, 48));
    }
}
