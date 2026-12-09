use super::assets::AssetEntry;
use super::raster_prep::{Prepared, RasterPrep, Target};
use super::resources::pinned_assets::AssetRegistration;
use crate::render::images::AssetFootprint;
use skia_safe::{gpu, Data, Image};

/// Upload `raster` to a GPU texture, answering it and whether it carries a
/// mip chain, so the caller's `mipmapped` flag and VRAM estimate stay honest.
///
/// With `want_mip` the GPU builds the chain from the base level, already at
/// the size it draws: the raster is uploaded, then copied into a mipmapped
/// texture. Should either step fail, the caller gets what was made (the plain
/// texture, or the raster itself for Skia to upload where it is drawn).
pub(super) fn upload_raster(
    raster: &Image,
    ctx: &mut gpu::DirectContext,
    want_mip: bool,
) -> (Image, bool) {
    let Some(base) = raster.new_texture_image(ctx, gpu::Mipmapped::No) else {
        return (raster.clone(), false);
    };
    if !want_mip {
        return (base, false);
    }
    match base.new_texture_image(ctx, gpu::Mipmapped::Yes) {
        Some(mipped) => (mipped, true),
        None => (base, false),
    }
}

/// The upload size this frame's `footprint` asks of a `native` source: the
/// displayed footprint, never above native; an atlas keeps the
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

/// `upload_target` plus the mip gate: the SMALLEST footprint decides (any
/// referencing node drawing it smaller), not the largest one that sizes it.
pub(super) fn upload_shape(
    footprint: AssetFootprint,
    native_w: u32,
    native_h: u32,
) -> Option<((u32, u32), bool)> {
    let size = upload_target(footprint, native_w, native_h)?;
    let mips = !footprint.atlas && footprint.wants_mipmaps(native_w as f32, native_h as f32);
    Some((size, mips))
}

/// Ensure an asset's GPU texture is resident at the size and mip mode this
/// frame's footprint wants. `footprint` aggregates the asset's visible
/// referencing nodes (`AssetFootprint`): the LARGEST draw sizes the upload and
/// the SMALLEST decides whether it needs a mip chain, so an asset shared by a
/// hero and a thumbnail minifies cleanly in the thumbnail.
///
/// The texture is the displayed footprint, never above native nor
/// `MAX_IMAGE_UPLOAD_PX`, so a 4000×3000 photo shown at 200 px uploads a
/// 200 px texture rather than 48 MB.
///
///   * a resident texture that already serves the target → nothing to do;
///   * otherwise the raster at the target is prepared by `RasterPrep` (decode
///     and resample off the render thread where the host has threads) and
///     uploaded once ready; the mip chain is built on the GPU.
///
/// A preparation not finished yet, or an upload past the per-frame budget
/// (`image_upload_fits`), is `Deferred`: the entry keeps the texture it shows
/// (or its placeholder) and the caller retries it next frame. A malformed
/// asset is `Skipped` until it is registered again.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum UploadOutcome {
    /// Already resident at the target size + mode — no work, no budget spent.
    Skipped,
    /// A (re)upload was performed this call (decode may or may not have run).
    Uploaded,
    /// A (re)upload was needed but the per-frame budget was exhausted — deferred.
    Deferred,
}

/// Materialize `cpu_source` by decoding the registration
/// (`raster_prep::decode`, bumping the decode counter), for a PDF export that
/// embeds the full source. `true` when the raster is (now) resident; `false`
/// when the bytes are malformed. A no-op returning `true` when already
/// materialized.
pub(super) fn ensure_cpu_source(entry: &mut AssetEntry) -> bool {
    if entry.cpu_source.is_some() {
        return true;
    }
    crate::metrics::bump_image_decodes();
    let Some(decoded) = super::raster_prep::decode(&entry.registration) else {
        return false; // malformed — retried next frame
    };
    entry.set_cpu_source(Some(decoded));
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
        None if src.is_some() && (native_w, native_h) == (target_w, target_h) => None,
        None => {
            let registration = entry.registration.clone();
            let target = Target::Exact {
                size: (target_w, target_h),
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

    // Defer when the per-frame upload budget is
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
                (target_w, target_h),
                Target::Exact {
                    size: (target_w, target_h),
                },
            );
        }
        return UploadOutcome::Deferred;
    }
    let Some(upload_src) = raster.as_ref().or(src.as_ref()) else {
        return UploadOutcome::Skipped;
    };
    let (texture, mipped) = upload_raster(upload_src, ctx, want_mip);
    entry.upload_px = (upload_src.width(), upload_src.height());
    entry.gpu_texture = Some(texture);
    entry.mipmapped = mipped;
    crate::metrics::bump_image_uploads(texture_bytes((target_w, target_h), mipped) as u64);
    UploadOutcome::Uploaded
}

#[cfg(all(test, feature = "metal"))]
mod upload_tests_metal {
    use super::upload_raster;

    /// A prepared raster carries no mip chain; the upload builds one on the
    /// GPU, so a zoomed-out image still minifies through mips.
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
        assert!(mipped);
        assert!(uploaded.is_texture_backed());
        assert!(uploaded.has_mipmaps(), "the chain is attached");
        assert_eq!((uploaded.width(), uploaded.height()), (64, 48));
    }
}
