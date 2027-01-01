//! CPU preparation of image uploads: decoding encoded bytes and resampling the
//! decoded raster to the size the next texture upload needs.
//!
//! Both are CPU work proportional to the image (milliseconds for a resample,
//! up to hundreds for a large decode), and the render thread owes the display
//! a frame every refresh. On a host with threads the work runs on a
//! small pool and the render thread only collects finished rasters; a frame
//! that finds its raster not ready keeps the texture (or placeholder) it has and
//! asks again next frame. Without threads (wasm) the web host hands the work to
//! a worker running this same code (`remote`), which keeps the decoded sources
//! itself; without one a request is prepared inline.
//!
//! A prepared raster is a function of the registration (by identity) and the
//! upload target, computed by the same `prepare` everywhere, so where it was
//! computed never changes its pixels. A prepared raster never carries a mip
//! chain: the upload builds one on the GPU (`raster::upload_raster`) from the
//! texture already at the size it draws, like everything else drawn there.

use super::resources::pinned_assets::AssetRegistration;
use skia_safe::codec::EncodedOrigin;
use skia_safe::{
    sampling_options::FilterMode, Data, EncodedImageFormat, Image, ImageInfo, SamplingOptions,
};
use std::collections::HashMap;
use std::sync::Arc;

pub mod remote;

/// Jobs in flight at once. Each holds at most one decoded source and one
/// target-sized raster, so this bounds the memory preparation adds.
const MAX_IN_FLIGHT: usize = 8;

/// Finished preparations kept for a later request. One nobody asks for again
/// (its node scrolled away) is dropped oldest first, so they stay bounded too.
const MAX_DONE: usize = 2 * MAX_IN_FLIGHT;

/// A visible image asks for its preparation every frame; one unclaimed this
/// long belongs to a node nobody draws any more.
const UNCLAIMED_TTL: std::time::Duration = std::time::Duration::from_secs(1);

/// One preparation: decode `registration` when `source` is absent, then
/// resample to the target `target_for` picks from the native size.
pub(super) struct Job {
    asset: u32,
    registration: Arc<AssetRegistration>,
    source: Option<Image>,
    /// The halvings of `source` already made (`downsample_from`).
    levels: Vec<Image>,
    target: Target,
}

/// How the upload follows from the native size: its pixel size and whether it
/// carries a mip chain. Plain data, so a worker computes what the render thread
/// would.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Target {
    /// Known exactly (the source is already known).
    Exact { size: (u32, u32) },
    /// The stepped footprint target, known once the source is decoded.
    Footprint(crate::render::images::AssetFootprint),
    /// A part of the source, `[left, top, right, bottom]` in source pixels,
    /// at `size`: an image detail (`images::detail`).
    Region { region: [u32; 4], size: (u32, u32) },
}

/// A resolved upload: its pixel size. Its mip chain is the upload's
/// (`raster::upload_raster`), so it is no part of the raster prepared for it.
pub(super) type Upload = (u32, u32);

impl Target {
    fn resolve(self, native_w: u32, native_h: u32) -> Option<Upload> {
        match self {
            Target::Exact { size } => Some(size),
            Target::Footprint(footprint) => {
                super::raster::upload_target(footprint, native_w, native_h)
            }
            Target::Region { size, .. } => Some(size),
        }
    }

    fn region(self) -> Option<[u32; 4]> {
        match self {
            Target::Region { region, .. } => Some(region),
            _ => None,
        }
    }
}

/// A finished preparation.
struct Done {
    registration: Arc<AssetRegistration>,
    /// The decoded source, when the job decoded one.
    decoded: Option<Image>,
    /// The raster to upload as `upload`, or `None` when the source itself is.
    resized: Option<Image>,
    /// The chain of the source's halvings the resample went through.
    levels: Vec<Image>,
    upload: Option<Upload>,
    /// The part of the source it holds, for a `Target::Region`.
    region: Option<[u32; 4]>,
    /// The source's native pixel size, when the job knew it.
    native: Option<(u32, u32)>,
    failed: bool,
}

impl Done {
    fn failed(registration: Arc<AssetRegistration>) -> Self {
        Done {
            registration,
            decoded: None,
            resized: None,
            levels: Vec::new(),
            upload: None,
            region: None,
            native: None,
            failed: true,
        }
    }

    /// Estimated host bytes of the rasters this result holds.
    fn bytes(&self) -> usize {
        let raster = |image: &Image| image.width() as usize * image.height() as usize * 4;
        self.decoded
            .iter()
            .chain(&self.resized)
            .chain(&self.levels)
            .map(raster)
            .sum()
    }
}

/// What a request finds.
pub(super) enum Prepared {
    /// Not ready yet; ask again next frame.
    Pending,
    /// The bytes do not decode.
    Failed,
    /// The source is decoded, but prepared for a target this frame no longer
    /// wants: keep it, the resample follows.
    Decoded(Image),
    /// `decoded` is the newly decoded source (when the request had none);
    /// `raster` is what to upload: `None` meaning the source as it is;
    /// `levels` the chain of the source's halvings the resample went
    /// through, to keep with it when longer than the one it has.
    /// `native` is the source's pixel size, also when the source itself is
    /// kept by the preparation service rather than handed back.
    Ready {
        decoded: Option<Image>,
        raster: Option<Image>,
        levels: Vec<Image>,
        native: Option<(u32, u32)>,
    },
}

/// The most pixels an image may decode to: 16384 × 16384, 1 GiB of RGBA. The
/// web canvas's preparation worker decodes one such source and its halvings
/// within the 2 GiB its module can grow to (`remote`). The product scales an
/// image down to this when it is brought into a document.
pub const MAX_IMAGE_PIXELS: u64 = 16384 * 16384;

#[cfg(feature = "blood")]
#[repr(C)]
struct DiscoveryCompletion {
    matches_in_flight: bool,
    remove_in_flight: bool,
    sequence: u64,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_discovery_collect(
        finished: *mut DiscoveryCompletion,
        len: usize,
        batch: *mut u64,
        sequence: *mut u64,
    );
    fn crystal_discovery_raster_admit(
        target_resolved: bool,
        same_upload: bool,
        same_region: bool,
        already_decoded: bool,
        supplied_source: bool,
    ) -> u8;
    fn crystal_resource_area_average(
        pixels: *const u8,
        pixels_len: usize,
        from_w: u32,
        from_h: u32,
        to_w: u32,
        to_h: u32,
        out: *mut u8,
        out_len: usize,
    );
    fn crystal_resource_halving(from: u32, to: u32, remaining_reduction: u32) -> u32;
    fn crystal_resource_image_decodable(width: u32, height: u32, max_pixels: u64) -> bool;
    fn crystal_resource_evictable_preparation(
        batch: u64,
        latest: u64,
        previous: u64,
        wanted: u64,
        epoch: u64,
    ) -> bool;
    fn crystal_resource_prepare_request(
        in_flight_current: bool,
        in_flight_count: usize,
        max_in_flight: usize,
    ) -> bool;
}

/// Whether an image of `(w, h)` may be decoded (`MAX_IMAGE_PIXELS`).
fn decodable(w: u32, h: u32) -> bool {
    #[cfg(feature = "blood")]
    {
        crate::blood::checked(|| unsafe {
            crystal_resource_image_decodable(w, h, MAX_IMAGE_PIXELS)
        })
    }
    #[cfg(not(feature = "blood"))]
    {
        w > 0 && h > 0 && u64::from(w) * u64::from(h) <= MAX_IMAGE_PIXELS
    }
}

/// Decode an encoded registration to a concrete CPU raster. A lazy image would
/// defer the decode to its first upload, back on the render thread. An image
/// whose header declares more than `MAX_IMAGE_PIXELS` is refused before any
/// decode, so no image can exhaust the memory it is decoded in.
pub(super) fn decode(registration: &AssetRegistration) -> Option<Image> {
    let bytes = registration.encoded_bytes()?;
    let (w, h) = registration.pixel_dimensions()?;
    if !decodable(w, h) {
        return None;
    }
    let lazy = Image::from_encoded(Data::new_copy(bytes))?;
    let raster = lazy
        .make_raster_image(None, skia_safe::image::CachingHint::Disallow)
        .unwrap_or(lazy);
    Some(raster.make_non_texture_image(None).unwrap_or(raster))
}

/// A decode of a JPEG at an eighth, a quarter or half its size: opened, so that
/// its size is known, but not run.
pub(super) struct ReducedDecode {
    codec: skia_safe::Codec<'static>,
    /// The pixels it makes, as the file stores them.
    size: skia_safe::ISize,
    /// The photo's own size, upright.
    pub(super) native: (u32, u32),
    /// The size asked of a photo that large.
    pub(super) upload: Upload,
}

impl ReducedDecode {
    /// The smallest such decode that still leaves `REDUCED_KEEPS` source pixels
    /// for each pixel of the upload along both axes, so the area average has the
    /// last word on how it looks. The decoder skips the work of the pixels it
    /// never makes and the raster is a fraction of the photo's. `upload` answers
    /// the size wanted of a photo of the upright size it is given. `None` when no
    /// such decode exists, or for another format.
    pub(super) fn of(
        registration: &AssetRegistration,
        upload: impl FnOnce((u32, u32)) -> Option<Upload>,
    ) -> Option<Self> {
        let bytes = registration.encoded_bytes()?;
        let codec = skia_safe::Codec::from_data(Data::new_copy(bytes))?;
        let stored = codec.dimensions();
        if codec.encoded_format() != EncodedImageFormat::JPEG
            || !decodable(stored.width as u32, stored.height as u32)
        {
            return None;
        }
        let turned = codec.origin().swaps_width_height();
        let native = upright(stored, turned);
        let upload = upload(native)?;
        let enough = |size: skia_safe::ISize| {
            let (w, h) = upright(size, turned);
            w >= upload.0.saturating_mul(REDUCED_KEEPS)
                && h >= upload.1.saturating_mul(REDUCED_KEEPS)
        };
        let size = [0.125, 0.25, 0.5]
            .into_iter()
            .map(|scale| codec.get_scaled_dimensions(scale))
            .find(|&size| size != stored && enough(size))?;
        Some(Self {
            codec,
            size,
            native,
            upload,
        })
    }

    /// The bytes of its pixels.
    pub(super) fn pixel_bytes(&self) -> usize {
        self.size.width.max(0) as usize * self.size.height.max(0) as usize * 4
    }

    /// The photo upright. `None` when it does not decode as a whole.
    pub(super) fn run(mut self) -> Option<Image> {
        let info = self.codec.info().with_dimensions(self.size);
        let row_bytes = info.min_row_bytes();
        let mut pixels = vec![0u8; info.compute_byte_size(row_bytes)];
        let result = self
            .codec
            .get_pixels_with_options(&info, &mut pixels, row_bytes, None);
        if result != skia_safe::codec::Result::Success {
            return None;
        }
        let stored =
            skia_safe::images::raster_from_data(&info, Data::new_copy(&pixels), row_bytes)?;
        drop(pixels);
        let origin = self.codec.origin();
        if origin == EncodedOrigin::TopLeft {
            return Some(stored);
        }
        let (w, h) = upright(self.size, origin.swaps_width_height());
        let size = (w as i32, h as i32);
        let mut surface = skia_safe::surfaces::raster(&info.with_dimensions(size), None, None)?;
        let canvas = surface.canvas();
        canvas.concat(&origin.to_matrix(size));
        canvas.draw_image(&stored, (0, 0), None);
        Some(surface.image_snapshot())
    }
}

fn upright(stored: skia_safe::ISize, turned: bool) -> (u32, u32) {
    let (w, h) = (stored.width as u32, stored.height as u32);
    if turned {
        (h, w)
    } else {
        (w, h)
    }
}

/// Source pixels a reduced decode leaves along each axis for one pixel of the
/// upload (`ReducedDecode`). A hard edge falls into the middle of a reduced
/// pixel; the more of them make one pixel of the upload, the less it shows.
const REDUCED_KEEPS: u32 = 4;

/// The raster an upload of `src` as `upload` sends: resampled to its size, from
/// the nearest of its `levels` (`downsample_from`). `None` when that is the
/// source as it is. Also answers the chain of halvings it went through. A
/// wanted mip chain is the upload's (`raster::upload_raster`).
fn prepare(src: &Image, levels: &[Image], (w, h): Upload) -> (Option<Image>, Vec<Image>) {
    if w == 0 || h == 0 || (src.width() as u32, src.height() as u32) == (w, h) {
        return (None, Vec::new());
    }
    downsample_from(src, levels, (w, h))
}

/// Bring `src` to `target` the way every image the canvas or an export shows is
/// brought down: each output pixel is the area average of the source pixels it
/// covers, as a photo looks when it is simply seen smaller (`downsample_from`).
pub(super) fn downsample(src: &Image, target: (u32, u32)) -> Option<Image> {
    downsample_from(src, &[], target).0
}

/// `downsample`, starting from the nearest of `levels`, the successive 2×2
/// halvings of `src` an earlier call made; answers the raster and the chain of
/// halvings it went through (the kept ones and any it made), for the caller to
/// keep with `src` when it is longer than `levels`.
///
/// A bilinear or cubic resample reads a fixed few source pixels per output
/// pixel and skips the rest, so below a 2× reduction fine detail turns to moiré
/// and a zoomed-out photo reads grainy beside crisp vectors. So every output
/// pixel is the exact area average of the source pixels it covers
/// (`area_average`). It starts from a 2×2 halving of `src` (Skia's bilinear at
/// 2× is the 2×2 box) while at least `HALVING_KEEPS` of the reduction is left
/// after it: two box filters in a row are softer than one, but with that much
/// left to average the difference stays below a level of 8-bit colour, and the
/// average reads a quarter of the pixels. The halvings depend only on `src`,
/// so a zoom that asks for a new size again resamples from the nearest one.
///
/// An axis the target enlarges is resampled bilinearly instead, which has no
/// pixels to skip. Premultiplied RGBA8, so transparent pixels carry no colour
/// into the average; the source's colour space is kept. The results own their
/// pixels.
pub(super) fn downsample_from(
    src: &Image,
    levels: &[Image],
    target: (u32, u32),
) -> (Option<Image>, Vec<Image>) {
    let (target_w, target_h) = (target.0.max(1), target.1.max(1));
    let (w, h) = (src.width() as u32, src.height() as u32);
    let alpha = match src.alpha_type() {
        skia_safe::AlphaType::Opaque => skia_safe::AlphaType::Opaque,
        _ => skia_safe::AlphaType::Premul,
    };
    let info = |w: u32, h: u32| {
        ImageInfo::new(
            (w as i32, h as i32),
            skia_safe::ColorType::RGBA8888,
            alpha,
            src.color_space(),
        )
    };
    let sampling = SamplingOptions::new(FilterMode::Linear, skia_safe::MipmapMode::None);
    if target_w > w || target_h > h {
        return (
            src.make_scaled(&info(target_w, target_h), sampling),
            Vec::new(),
        );
    }
    let mut chain = Vec::new();
    let mut current = src.clone();
    let (mut w, mut h) = (w, h);
    // Each axis is halved while it keeps enough reduction, so a long, thin
    // reduction (one axis brought down hundreds of times) reaches the area
    // average at a ratio its weights resolve too.
    #[cfg(not(feature = "blood"))]
    let halve = |from: u32, to: u32| {
        if from / 2 >= to.saturating_mul(HALVING_KEEPS) {
            from.div_ceil(2)
        } else {
            from
        }
    };
    #[cfg(feature = "blood")]
    let halve = |from: u32, to: u32| {
        crate::blood::checked(|| unsafe { crystal_resource_halving(from, to, HALVING_KEEPS) })
    };
    loop {
        let next = (halve(w, target_w), halve(h, target_h));
        if next == (w, h) {
            break;
        }
        let kept = levels
            .get(chain.len())
            .filter(|image| (image.width() as u32, image.height() as u32) == next);
        current = match kept {
            Some(image) => image.clone(),
            None => match current.make_scaled(&info(next.0, next.1), sampling) {
                Some(image) => image,
                None => return (None, chain),
            },
        };
        chain.push(current.clone());
        (w, h) = next;
    }
    if (w, h) == (target_w, target_h) {
        return (Some(current), chain);
    }
    let mut pixels = vec![0u8; (w as usize) * (h as usize) * 4];
    if !current.read_pixels(
        &info(w, h),
        &mut pixels,
        w as usize * 4,
        (0, 0),
        skia_safe::image::CachingHint::Disallow,
    ) {
        return (None, chain);
    }
    let out = area_average(&pixels, (w, h), (target_w, target_h));
    let raster = skia_safe::images::raster_from_data(
        &info(target_w, target_h),
        Data::new_copy(&out),
        target_w as usize * 4,
    );
    (raster, chain)
}

/// How much of a reduction a 2×2 halving must leave for the area average
/// (`downsample_from`).
const HALVING_KEEPS: u32 = 8;

/// One in fixed point: area weights are fractions of `WEIGHT_ONE`.
#[cfg(any(test, not(feature = "blood")))]
const WEIGHT_BITS: u32 = 12;
#[cfg(any(test, not(feature = "blood")))]
const WEIGHT_ONE: u32 = 1 << WEIGHT_BITS;

/// Bring tightly packed RGBA8 `pixels` of size `from` down to `to`, each
/// output pixel the area average of the source pixels it covers: within one
/// level of it (rounded to 1/256 between the passes, then to a level).
///
/// Separable and in fixed point: each output row first sums the source rows
/// it covers, whole rows at a time (contiguous, so the compiler vectorises
/// it), into a row kept with 8 fractional bits; then each output pixel sums
/// the columns of that row it covers. Weights are 12-bit and sum to exactly
/// one per output pixel, so a flat colour stays exactly that colour.
#[cfg(not(feature = "blood"))]
fn area_average(pixels: &[u8], from: (u32, u32), to: (u32, u32)) -> Vec<u8> {
    let (w, tw, th) = (from.0 as usize, to.0 as usize, to.1 as usize);
    let rows = AreaWeights::new(from.1, to.1);
    let columns = AreaWeights::new(from.0, to.0);
    let mut sums = vec![0u32; w * 4];
    let mut row = vec![0u16; w * 4];
    let mut out = vec![0u8; tw * th * 4];
    for (y, line) in out.chunks_exact_mut(tw * 4).enumerate() {
        sums.fill(0);
        let (first, weights) = rows.of(y);
        for (k, &weight) in weights.iter().enumerate() {
            let source = &pixels[(first + k) * w * 4..][..w * 4];
            for (sum, &value) in sums.iter_mut().zip(source) {
                *sum += u32::from(value) * u32::from(weight);
            }
        }
        // value × 256, at most 255 × 256: fits a u16.
        for (value, &sum) in row.iter_mut().zip(&sums) {
            *value = ((sum + (1 << (WEIGHT_BITS - 9))) >> (WEIGHT_BITS - 8)) as u16;
        }
        for (x, px) in line.chunks_exact_mut(4).enumerate() {
            let (first, weights) = columns.of(x);
            let mut sum = [0u32; 4];
            for (k, &weight) in weights.iter().enumerate() {
                let source = &row[(first + k) * 4..][..4];
                for c in 0..4 {
                    sum[c] += u32::from(source[c]) * u32::from(weight);
                }
            }
            let round = 1 << (WEIGHT_BITS + 8 - 1);
            for c in 0..4 {
                px[c] = ((sum[c] + round) >> (WEIGHT_BITS + 8)).min(255) as u8;
            }
        }
    }
    out
}

#[cfg(feature = "blood")]
fn area_average(pixels: &[u8], from: (u32, u32), to: (u32, u32)) -> Vec<u8> {
    let size = to.0 as usize * to.1 as usize * 4;
    let mut out = vec![0; size];
    crate::blood::checked(|| unsafe {
        crystal_resource_area_average(
            pixels.as_ptr(),
            pixels.len(),
            from.0,
            from.1,
            to.0,
            to.1,
            out.as_mut_ptr(),
            out.len(),
        )
    });
    out
}

/// For each of `to` output pixels along an axis of `from` source pixels, the
/// first source pixel it covers and the weight of every one it covers: its
/// overlap with the output pixel's span, as a fraction of `WEIGHT_ONE`, the
/// weights of one output pixel summing to exactly `WEIGHT_ONE`.
#[cfg(any(test, not(feature = "blood")))]
struct AreaWeights {
    first: Vec<usize>,
    end: Vec<usize>,
    weights: Vec<u16>,
}

#[cfg(any(test, not(feature = "blood")))]
impl AreaWeights {
    fn new(from: u32, to: u32) -> Self {
        let scale = from as f64 / to as f64;
        let mut first = Vec::with_capacity(to as usize);
        let mut end = Vec::with_capacity(to as usize);
        let mut weights = Vec::new();
        for i in 0..to {
            let start = i as f64 * scale;
            let stop = ((i + 1) as f64 * scale).min(from as f64);
            let begin = start.floor() as usize;
            let last = (stop.ceil() as usize).min(from as usize).max(begin + 1);
            // Each weight is the difference of the rounded coverage up to its
            // pixel's two edges, so the weights are never negative and sum to
            // exactly `WEIGHT_ONE` (flat colour is kept) however many pixels
            // one output pixel spans, each within one unit of its overlap.
            let covered = |x: f64| {
                ((x.clamp(start, stop) - start) / scale * f64::from(WEIGHT_ONE)).round() as u32
            };
            for j in begin..last {
                let (a, b) = (covered(j as f64), covered(j as f64 + 1.0));
                weights.push((b - a) as u16);
            }
            first.push(begin);
            end.push(weights.len());
        }
        Self {
            first,
            end,
            weights,
        }
    }

    fn of(&self, i: usize) -> (usize, &[u16]) {
        let start = if i == 0 { 0 } else { self.end[i - 1] };
        (self.first[i], &self.weights[start..self.end[i]])
    }
}

/// The asset id whose preparation panics, for the worker's unwind test.
#[cfg(test)]
const PANICKING_ASSET: u32 = u32::MAX;

/// `run`, answering a panic in decode or resample as a failed preparation, so
/// the asset resolves to its placeholder and the pool thread lives on. The
/// wasm build aborts on a panic instead: its worker's host replaces the
/// worker and fails the job it stopped twice on.
fn run_guarded(job: Job) -> (u32, Done) {
    let (asset, registration) = (job.asset, job.registration.clone());
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(job)))
        .unwrap_or_else(|_| (asset, Done::failed(registration)))
}

fn run(job: Job) -> (u32, Done) {
    #[cfg(test)]
    assert_ne!(job.asset, PANICKING_ASSET, "a preparation that panics");
    let decoded = match job.source {
        Some(_) => None,
        None => match decode(&job.registration) {
            Some(image) => Some(image),
            None => return (job.asset, Done::failed(job.registration)),
        },
    };
    let source = job
        .source
        .as_ref()
        .or(decoded.as_ref())
        .expect("source or decoded");
    let native = (source.width() as u32, source.height() as u32);
    let upload = job.target.resolve(native.0, native.1);
    let levels = if decoded.is_some() {
        &[][..]
    } else {
        &job.levels[..]
    };
    let region = job.target.region();
    let (resized, levels) = match (upload, region) {
        (Some(size), Some(region)) => (crop_and_downsample(source, region, size), Vec::new()),
        (Some(upload), None) => prepare(source, levels, upload),
        (None, _) => (None, Vec::new()),
    };
    (
        job.asset,
        Done {
            registration: job.registration,
            decoded,
            resized,
            levels,
            upload,
            region,
            native: Some(native),
            failed: false,
        },
    )
}

/// `region` of `source` (`[left, top, right, bottom]` in its pixels) brought
/// to `size` by `downsample`. `None` when the region is empty or outside it.
fn crop_and_downsample(source: &Image, region: [u32; 4], size: (u32, u32)) -> Option<Image> {
    let [left, top, right, bottom] = region;
    let bounds = skia_safe::IRect::from_ltrb(
        left as i32,
        top as i32,
        (right as i32).min(source.width()),
        (bottom as i32).min(source.height()),
    );
    if bounds.is_empty() {
        return None;
    }
    let part = source.make_subset(
        None,
        bounds,
        skia_safe::image::RequiredProperties { mipmapped: false },
    )?;
    if (part.width() as u32, part.height() as u32) == size {
        return Some(part);
    }
    downsample(&part, size)
}

/// What a preparation is keyed by: its asset, and whether it prepares part of
/// the source (an image detail) rather than the whole texture. The two run
/// side by side and neither replaces the other.
type Key = (u32, bool);

/// A finished preparation waiting for its request.
struct Waiting {
    sequence: u64,
    /// The collection that brought it in; the latest one is never trimmed.
    batch: u64,
    /// When it arrived, or a frame last asked for it.
    since: std::time::Instant,
    /// The trim epoch a frame last asked for it in; such a result is kept.
    wanted: u64,
    done: Done,
}

/// The preparation queue a `RenderState` owns.
pub(crate) struct RasterPrep {
    pool: pool::Pool,
    /// The registration each asset's in-flight job prepares.
    in_flight: HashMap<Key, Arc<AssetRegistration>>,
    done: HashMap<Key, Waiting>,
    /// Registrations whose preparation failed: answered `Failed` until re-registered.
    failed: HashMap<u32, Arc<AssetRegistration>>,
    sequence: u64,
    batch: u64,
    /// The latest batch at the last trim: one collected since is spared.
    trimmed_batch: u64,
    /// Advances at every trim; results wanted since the last one are kept.
    epoch: u64,
    /// The CPU decoded-raster budget finished results are held to.
    byte_limit: usize,
    unclaimed_ttl: std::time::Duration,
}

impl Default for RasterPrep {
    fn default() -> Self {
        Self::new()
    }
}

impl RasterPrep {
    pub(crate) fn new() -> Self {
        Self {
            pool: pool::Pool::new(),
            in_flight: HashMap::new(),
            done: HashMap::new(),
            failed: HashMap::new(),
            sequence: 0,
            batch: 0,
            trimmed_batch: 0,
            epoch: 0,
            byte_limit: crate::budget::VramBudget::default().cpu_decoded_limit_bytes(),
            unclaimed_ttl: UNCLAIMED_TTL,
        }
    }

    /// Hold finished results to `bytes` (the CPU decoded-raster budget).
    pub(super) fn set_byte_limit(&mut self, bytes: usize) {
        self.byte_limit = bytes;
        self.trim();
    }

    /// Drop whatever was prepared for `asset`: its registration changed or left.
    pub(super) fn forget(&mut self, asset: u32) {
        self.collect();
        self.done.retain(|&(id, _), _| id != asset);
        self.failed.remove(&asset);
    }

    /// Drop every finished result nobody has claimed yet.
    pub(super) fn clear_finished(&mut self) {
        self.collect();
        self.done.clear();
    }

    /// Collect, then drop results unclaimed past their time, then the oldest
    /// over the count or byte bound. The latest collection and results a frame
    /// asked for since the last trim are kept: dropping them would re-decode.
    #[cfg(not(feature = "blood"))]
    pub(super) fn trim(&mut self) {
        self.collect();
        let epoch = self.epoch;
        self.epoch += 1;
        if self.done.is_empty() {
            return;
        }
        let now = std::time::Instant::now();
        let (ttl, latest) = (self.unclaimed_ttl, self.batch);
        // The latest collection is spared until a frame could claim it: only
        // when it arrived since the last trim. Unclaimed past that, it is
        // bounded like any other.
        let fresh = self.trimmed_batch;
        self.trimmed_batch = latest;
        let kept = |w: &Waiting| (w.batch == latest && w.batch > fresh) || w.wanted == epoch;
        self.done
            .retain(|_, w| kept(w) || now.duration_since(w.since) < ttl);
        let mut bytes: usize = self.done.values().map(|w| w.done.bytes()).sum();
        let mut oldest: Vec<(u64, Key, usize)> = self
            .done
            .iter()
            .filter(|(_, w)| !kept(w))
            .map(|(&key, w)| (w.sequence, key, w.done.bytes()))
            .collect();
        oldest.sort_unstable();
        for (_, key, size) in oldest {
            if self.done.len() <= MAX_DONE && bytes <= self.byte_limit {
                break;
            }
            self.done.remove(&key);
            bytes -= size;
        }
    }

    #[cfg(feature = "blood")]
    pub(super) fn trim(&mut self) {
        use super::resources::blood_eviction::{self, Candidate};

        self.collect();
        let epoch = self.epoch;
        self.epoch += 1;
        if self.done.is_empty() {
            return;
        }
        let now = std::time::Instant::now();
        let previous = std::mem::replace(&mut self.trimmed_batch, self.batch);
        let mut keys = Vec::with_capacity(self.done.len());
        let mut candidates = Vec::with_capacity(self.done.len());
        let mut total_bytes = 0;
        for (&key, waiting) in &self.done {
            let eligible = crate::blood::checked(|| unsafe {
                crystal_resource_evictable_preparation(
                    waiting.batch,
                    self.batch,
                    previous,
                    waiting.wanted,
                    epoch,
                )
            });
            let bytes = waiting.done.bytes();
            total_bytes += bytes;
            candidates.push(Candidate {
                index: keys.len(),
                order: waiting.sequence,
                bytes,
                eligible,
                expired: now.duration_since(waiting.since) >= self.unclaimed_ttl,
            });
            keys.push(key);
        }
        for index in blood_eviction::trim(&candidates, total_bytes, self.byte_limit, MAX_DONE) {
            self.done.remove(&keys[index]);
        }
    }

    fn collect(&mut self) {
        let finished = self.pool.finished();
        self.take(finished);
    }

    #[cfg(feature = "blood")]
    fn take(&mut self, finished: Vec<(u32, Done)>) {
        if finished.is_empty() {
            return;
        }
        let since = std::time::Instant::now();
        let mut plan: Vec<_> = finished
            .iter()
            .map(|(asset, done)| {
                let key = (*asset, done.region.is_some());
                DiscoveryCompletion {
                    matches_in_flight: self
                        .in_flight
                        .get(&key)
                        .is_some_and(|registration| Arc::ptr_eq(registration, &done.registration)),
                    remove_in_flight: false,
                    sequence: 0,
                }
            })
            .collect();
        crate::blood::checked(|| unsafe {
            crystal_discovery_collect(
                plan.as_mut_ptr(),
                plan.len(),
                &mut self.batch,
                &mut self.sequence,
            )
        });
        for ((asset, done), action) in finished.into_iter().zip(plan) {
            let key = (asset, done.region.is_some());
            if action.remove_in_flight {
                self.in_flight.remove(&key);
            }
            self.done.insert(
                key,
                Waiting {
                    sequence: action.sequence,
                    batch: self.batch,
                    since,
                    wanted: u64::MAX,
                    done,
                },
            );
        }
    }

    #[cfg(not(feature = "blood"))]
    fn take(&mut self, finished: Vec<(u32, Done)>) {
        if finished.is_empty() {
            return;
        }
        self.batch += 1;
        let since = std::time::Instant::now();
        for (asset, done) in finished {
            let key = (asset, done.region.is_some());
            if self
                .in_flight
                .get(&key)
                .is_some_and(|reg| Arc::ptr_eq(reg, &done.registration))
            {
                self.in_flight.remove(&key);
            }
            self.sequence += 1;
            let waiting = Waiting {
                sequence: self.sequence,
                batch: self.batch,
                since,
                wanted: u64::MAX,
                done,
            };
            self.done.insert(key, waiting);
        }
    }

    /// Whether a finished preparation for `asset`'s current registration
    /// waits. A result asked for is kept until the next trim's claim chance.
    pub(super) fn finished(&mut self, asset: u32, registration: &Arc<AssetRegistration>) -> bool {
        self.collect();
        if self.has_failed(asset, registration) {
            return true;
        }
        let (epoch, now) = (self.epoch, std::time::Instant::now());
        self.done.get_mut(&(asset, false)).is_some_and(|w| {
            let current = Arc::ptr_eq(&w.done.registration, registration);
            if current {
                (w.wanted, w.since) = (epoch, now);
            }
            current
        })
    }

    fn has_failed(&self, asset: u32, registration: &Arc<AssetRegistration>) -> bool {
        self.failed
            .get(&asset)
            .is_some_and(|reg| Arc::ptr_eq(reg, registration))
    }

    /// Block on the pool until nothing is in flight, or `timeout` passes.
    pub(crate) fn wait_idle(&mut self, timeout: std::time::Duration) -> bool {
        let deadline = std::time::Instant::now() + timeout;
        loop {
            self.collect();
            if self.in_flight.is_empty() {
                return true;
            }
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return false;
            }
            let arrived = self.pool.wait(left);
            self.take(arrived);
        }
    }

    /// Hold a claimed raster the upload budget turned away until a frame asks
    /// for `target` again.
    pub(super) fn keep(
        &mut self,
        asset: u32,
        registration: &Arc<AssetRegistration>,
        raster: Image,
        upload: Upload,
        target: Target,
    ) {
        let region = target.region();
        self.sequence += 1;
        let done = Done {
            registration: registration.clone(),
            decoded: None,
            resized: Some(raster),
            levels: Vec::new(),
            upload: Some(upload),
            region,
            native: None,
            failed: false,
        };
        let waiting = Waiting {
            sequence: self.sequence,
            batch: self.batch,
            since: std::time::Instant::now(),
            wanted: self.epoch,
            done,
        };
        self.done.insert((asset, region.is_some()), waiting);
    }

    /// The raster to upload for `asset` at `target`, from `source` (decoded
    /// first when `None`). Submits the work when nothing for it is running.
    pub(super) fn request(
        &mut self,
        asset: u32,
        registration: &Arc<AssetRegistration>,
        source: Option<&Image>,
        levels: &[Image],
        target: Target,
    ) -> Prepared {
        self.collect();
        if self.has_failed(asset, registration) {
            return Prepared::Failed;
        }
        let key = (asset, target.region().is_some());
        if let Some(Waiting { done, .. }) = self.done.remove(&key) {
            if Arc::ptr_eq(&done.registration, registration) {
                if done.failed {
                    self.failed.insert(asset, done.registration);
                    return Prepared::Failed;
                }
                let native = source
                    .or(done.decoded.as_ref())
                    .map(|src| (src.width() as u32, src.height() as u32))
                    .or(done.native);
                // Only a footprint needs the native size to resolve.
                let wanted = match target {
                    Target::Footprint(_) => native.and_then(|(w, h)| target.resolve(w, h)),
                    _ => target.resolve(0, 0),
                };
                #[cfg(feature = "blood")]
                let admission = crate::blood::checked(|| unsafe {
                    crystal_discovery_raster_admit(
                        wanted.is_some(),
                        wanted == done.upload,
                        target.region() == done.region,
                        done.decoded.is_some(),
                        source.is_some(),
                    )
                });
                #[cfg(not(feature = "blood"))]
                let admission = if wanted.is_some()
                    && wanted == done.upload
                    && target.region() == done.region
                {
                    2
                } else if source.is_none() && done.decoded.is_some() {
                    3
                } else {
                    0
                };
                match admission {
                    2 => {
                        return Prepared::Ready {
                            decoded: done.decoded,
                            raster: done.resized,
                            levels: done.levels,
                            native,
                        }
                    }
                    3 => return Prepared::Decoded(done.decoded.expect("admitted decoded raster")),
                    0 => {}
                    _ => unreachable!("invalid raster preparation admission"),
                }
            }
        }
        let in_flight = self
            .in_flight
            .get(&key)
            .is_some_and(|reg| Arc::ptr_eq(reg, registration));
        #[cfg(not(feature = "blood"))]
        let admit = !in_flight && self.in_flight.len() < MAX_IN_FLIGHT;
        #[cfg(feature = "blood")]
        let admit = crate::blood::checked(|| unsafe {
            crystal_resource_prepare_request(in_flight, self.in_flight.len(), MAX_IN_FLIGHT)
        });
        if !admit {
            return Prepared::Pending;
        }
        let job = Job {
            asset,
            registration: registration.clone(),
            source: source.cloned(),
            levels: levels.to_vec(),
            target,
        };
        match self.pool.submit(job) {
            Ok(()) => {
                self.in_flight.insert(key, registration.clone());
                Prepared::Pending
            }
            // No worker: prepare inline.
            Err(job) => {
                let (_, done) = run_guarded(job);
                if done.failed {
                    self.failed.insert(asset, done.registration);
                    Prepared::Failed
                } else {
                    Prepared::Ready {
                        decoded: done.decoded,
                        raster: done.resized,
                        levels: done.levels,
                        native: done.native,
                    }
                }
            }
        }
    }
}

/// Threads, unless a test hands the work to a stand-in worker (`remote`).
#[cfg(not(target_arch = "wasm32"))]
mod pool {
    use super::{remote, run_guarded, Done, Job};
    use std::sync::{mpsc, Arc, Mutex};

    pub(super) struct Pool {
        jobs: Option<mpsc::Sender<Job>>,
        results: mpsc::Receiver<(u32, Done)>,
        result_tx: mpsc::Sender<(u32, Done)>,
        started: bool,
        remote: remote::Client,
    }

    impl Pool {
        pub(super) fn new() -> Self {
            let (result_tx, results) = mpsc::channel();
            Self {
                jobs: None,
                results,
                result_tx,
                started: false,
                remote: remote::Client::new(),
            }
        }

        fn start(&mut self) {
            self.started = true;
            let (tx, rx) = mpsc::channel::<Job>();
            let rx = Arc::new(Mutex::new(rx));
            // Leave a core for the render thread and one for the host.
            let workers = std::thread::available_parallelism()
                .map_or(2, |n| n.get().saturating_sub(2))
                .clamp(1, 4);
            let mut spawned = false;
            for i in 0..workers {
                let rx = rx.clone();
                let out = self.result_tx.clone();
                let builder = std::thread::Builder::new().name(format!("render-core-raster-{i}"));
                let ok = builder
                    .spawn(move || loop {
                        let job = match rx.lock() {
                            Ok(rx) => rx.recv(),
                            Err(_) => return,
                        };
                        let Ok(job) = job else { return };
                        if out.send(run_guarded(job)).is_err() {
                            return;
                        }
                    })
                    .is_ok();
                spawned |= ok;
            }
            if spawned {
                self.jobs = Some(tx);
            }
        }

        /// Queue `job`; hands it back when no worker can take it.
        pub(super) fn submit(&mut self, job: Job) -> Result<(), Job> {
            let job = match self.remote.submit(job) {
                Ok(()) => return Ok(()),
                Err(job) => job,
            };
            if !self.started {
                self.start();
            }
            match &self.jobs {
                Some(tx) => tx.send(job).map_err(|e| e.0),
                None => Err(job),
            }
        }

        pub(super) fn finished(&mut self) -> Vec<(u32, Done)> {
            let mut finished: Vec<_> = self.results.try_iter().collect();
            finished.extend(self.remote.finished());
            finished
        }

        /// Block until a result arrives (or `timeout`), then take every one waiting.
        pub(super) fn wait(&mut self, timeout: std::time::Duration) -> Vec<(u32, Done)> {
            let remote = self.remote.finished();
            if !remote.is_empty() {
                return remote;
            }
            match self.results.recv_timeout(timeout) {
                Ok(first) => std::iter::once(first)
                    .chain(self.results.try_iter())
                    .collect(),
                Err(_) => Vec::new(),
            }
        }
    }
}

/// Without threads the pool is the web host's worker when it has one
/// (`remote`), and inline otherwise.
#[cfg(target_arch = "wasm32")]
mod pool {
    use super::{remote, Done, Job};

    pub(super) struct Pool(remote::Client);

    impl Pool {
        pub(super) fn new() -> Self {
            Pool(remote::Client::new())
        }
        pub(super) fn submit(&mut self, job: Job) -> Result<(), Job> {
            self.0.submit(job)
        }
        pub(super) fn finished(&mut self) -> Vec<(u32, Done)> {
            self.0.finished()
        }
        pub(super) fn wait(&mut self, _: std::time::Duration) -> Vec<(u32, Done)> {
            self.0.finished()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::images::AssetFootprint;
    use skia_safe::{surfaces, Color, EncodedImageFormat};

    fn photo(w: i32, h: i32, seed: u8) -> Image {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("surface");
        let canvas = surface.canvas();
        canvas.clear(Color::from_rgb(20, 40, seed));
        let mut paint = skia_safe::Paint::default();
        for i in 0..40 {
            paint.set_color(Color::from_rgb(
                (i * 6) as u8,
                255 - (i * 5) as u8,
                seed ^ (i * 37) as u8,
            ));
            canvas.draw_circle(
                ((i * 13 % w) as f32, (i * 29 % h) as f32),
                9.0 + i as f32,
                &paint,
            );
        }
        surface.image_snapshot()
    }

    fn png(image: &Image) -> Vec<u8> {
        image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec()
    }

    /// An image whose header declares more than `MAX_IMAGE_PIXELS` is refused
    /// before it is decoded; one within the cap is not refused for its size.
    #[test]
    fn an_image_over_the_pixel_cap_is_refused_before_decode() {
        assert!(decodable(16384, 16384));
        assert!(decodable(65535, 4096));
        assert!(!decodable(16385, 16384));
        assert!(!decodable(0, 10));
        let mut bytes = png(&photo(8, 8, 1));
        // PNG IHDR: width and height, big-endian, at bytes 16 and 20.
        bytes[16..20].copy_from_slice(&20000u32.to_be_bytes());
        bytes[20..24].copy_from_slice(&20000u32.to_be_bytes());
        let oversized = AssetRegistration::encoded(bytes);
        assert_eq!(oversized.pixel_dimensions(), Some((20000, 20000)));
        assert!(decode(&oversized).is_none());
        let fine = AssetRegistration::encoded(png(&photo(8, 8, 1)));
        assert!(decode(&fine).is_some());
    }

    /// Premultiplied RGBA8, whatever the platform's native (N32) byte order:
    /// the assertions read `px[0]` as red.
    fn pixels(image: &Image) -> Vec<u8> {
        let info = ImageInfo::new(
            (image.width(), image.height()),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Premul,
            None,
        );
        let mut out = vec![0u8; (image.width() * image.height() * 4) as usize];
        assert!(image.read_pixels(
            &info,
            &mut out,
            image.width() as usize * 4,
            (0, 0),
            skia_safe::image::CachingHint::Allow
        ));
        out
    }

    fn footprint(w: f32, h: f32) -> AssetFootprint {
        let mut footprint = AssetFootprint::new();
        footprint.accumulate(w, h);
        footprint
    }

    /// Ask until the pool answers (bounded).
    fn settle(
        prep: &mut RasterPrep,
        asset: u32,
        reg: &Arc<AssetRegistration>,
        source: Option<&Image>,
        target: Target,
    ) -> Prepared {
        for _ in 0..5000 {
            match prep.request(asset, reg, source, &[], target) {
                Prepared::Pending => std::thread::sleep(std::time::Duration::from_millis(1)),
                other => return other,
            }
        }
        panic!("preparation never finished");
    }

    /// A photo shown far below its size keeps what it shows: every source pixel
    /// counts toward the texture, so fine detail averages to its true tone
    /// instead of aliasing. One white column in four is 25 % white; a single
    /// bilinear 8× pass samples only the black/white pair at each centre and
    /// reads 50 %.
    #[test]
    fn a_zoomed_out_image_averages_every_source_pixel() {
        let (w, h) = (512, 512);
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("surface");
        let canvas = surface.canvas();
        canvas.clear(Color::BLACK);
        let mut paint = skia_safe::Paint::default();
        paint.set_color(Color::WHITE);
        for x in (0..w).step_by(4) {
            canvas.draw_rect(
                skia_safe::Rect::from_xywh(x as f32, 0.0, 1.0, h as f32),
                &paint,
            );
        }
        let stripes = surface.image_snapshot();

        let small = downsample(&stripes, (64, 64)).expect("resampled");
        assert_eq!((small.width(), small.height()), (64, 64));
        for (i, px) in pixels(&small).chunks(4).enumerate() {
            let tone = px[0].max(px[1]).max(px[2]);
            assert!(
                (56..=72).contains(&tone),
                "pixel {i} reads {tone}, not the 25 % (≈64) its source averages to"
            );
        }
    }

    /// The fixed-point average is the exact area average within one level of
    /// an f64 reference at fractional and whole ratios, and a
    /// flat colour stays exactly that colour.
    #[test]
    fn the_area_average_is_exact_to_a_level() {
        let (w, h) = (97u32, 61u32);
        let pixels: Vec<u8> = (0..w * h * 4)
            .map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8)
            .collect();
        for to in [(40, 25), (13, 7), (97, 30), (1, 1)] {
            let out = area_average(&pixels, (w, h), to);
            let span = |from: u32, to: u32, i: u32| {
                let s = f64::from(from) / f64::from(to);
                (f64::from(i) * s, f64::from(i + 1) * s)
            };
            for y in 0..to.1 {
                for x in 0..to.0 {
                    let (x0, x1) = span(w, to.0, x);
                    let (y0, y1) = span(h, to.1, y);
                    for c in 0..4 {
                        let mut sum = 0.0;
                        for sy in y0.floor() as u32..(y1.ceil() as u32).min(h) {
                            let wy = y1.min(f64::from(sy) + 1.0) - y0.max(f64::from(sy));
                            for sx in x0.floor() as u32..(x1.ceil() as u32).min(w) {
                                let wx = x1.min(f64::from(sx) + 1.0) - x0.max(f64::from(sx));
                                sum +=
                                    f64::from(pixels[((sy * w + sx) * 4 + c) as usize]) * wx * wy;
                            }
                        }
                        let exact = sum / ((x1 - x0) * (y1 - y0));
                        let got = f64::from(out[((y * to.0 + x) * 4 + c) as usize]);
                        assert!(
                            (got - exact).abs() <= 1.0,
                            "{to:?} ({x}, {y}) channel {c}: {got} vs {exact:.2}"
                        );
                    }
                }
            }
        }
        let flat = [200u8, 17, 99, 255].repeat((w * h) as usize);
        assert!(area_average(&flat, (w, h), (13, 7))
            .chunks(4)
            .all(|px| px == [200, 17, 99, 255]));
    }

    /// However far one output pixel reaches, its weights are never negative
    /// and sum to exactly one, so no reduction wraps into garbage or tints a
    /// flat colour.
    #[test]
    fn area_weights_stay_whole_at_any_reduction() {
        for (from, to) in [
            (97, 40),
            (300, 1),
            (2999, 7),
            (10_000, 1),
            (8192, 3),
            (5, 5),
        ] {
            let weights = AreaWeights::new(from, to);
            for i in 0..to as usize {
                let (first, row) = weights.of(i);
                let sum: u32 = row.iter().map(|&w| u32::from(w)).sum();
                assert_eq!(sum, WEIGHT_ONE, "{from} -> {to}, pixel {i}");
                assert!(first + row.len() <= from as usize);
            }
        }
    }

    /// A long, thin reduction (one axis brought down hundreds of times) is
    /// halved along that axis first, and lands within a couple of levels of
    /// the exact average.
    #[test]
    fn a_long_thin_reduction_is_averaged_not_wrapped() {
        let (w, h) = (2400u32, 6u32);
        let mut surface = surfaces::raster_n32_premul((w as i32, h as i32)).expect("surface");
        let mut paint = skia_safe::Paint::default();
        let level = |x: u32| (x * 255 / (w - 1)) as u8;
        for x in 0..w {
            let v = level(x);
            paint.set_color(Color::from_rgb(v, 255 - v, 40));
            surface.canvas().draw_rect(
                skia_safe::Rect::from_xywh(x as f32, 0.0, 1.0, h as f32),
                &paint,
            );
        }
        let src = surface.image_snapshot();
        let (out, chain) = downsample_from(&src, &[], (2, 3));
        assert!(
            chain.iter().all(|level| level.height() as u32 == h),
            "only the long axis is halved"
        );
        let out = pixels(&out.expect("resampled"));
        for (i, px) in out.chunks(4).enumerate() {
            let x = (i % 2) as u32;
            let half = (x * w / 2..(x + 1) * w / 2).map(|x| f64::from(level(x)));
            let red = half.clone().sum::<f64>() / f64::from(w / 2);
            let error = (f64::from(px[0]) - red).abs();
            assert!(error <= 2.0, "pixel {i}: {px:?} vs red {red:.1}");
        }
    }

    /// A zoom asks for a new size again and again; each resample starts from
    /// the nearest halving an earlier one kept, and draws exactly what a
    /// resample from the full source draws.
    #[test]
    fn a_resample_from_kept_halvings_matches_one_from_the_source() {
        let source = photo(1000, 800, 3);
        let (_, chain) = downsample_from(&source, &[], (30, 24));
        assert_eq!(
            chain
                .iter()
                .map(|level| (level.width(), level.height()))
                .collect::<Vec<_>>(),
            vec![(500, 400), (250, 200)],
            "halved while eight times the target is left on both axes"
        );
        for target in [(30, 24), (61, 49), (100, 80), (240, 192)] {
            let (kept, longer) = downsample_from(&source, &chain, target);
            let fresh = downsample(&source, target).expect("resampled");
            assert_eq!(
                pixels(&kept.expect("resampled")),
                pixels(&fresh),
                "{target:?}"
            );
            assert!(
                longer.len() <= chain.len(),
                "nothing beyond the kept halvings"
            );
        }
    }

    #[test]
    fn a_prepared_raster_is_the_inline_resample_pixel_for_pixel() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 1))));
        let decoded = decode(&reg).expect("decodes");
        let upload = (120, 80);
        let inline = prepare(&decoded, &[], upload).0.expect("resampled");
        let mut prep = RasterPrep::new();
        let target = Target::Exact { size: upload };
        let Prepared::Ready {
            raster: Some(raster),
            ..
        } = settle(&mut prep, 7, &reg, Some(&decoded), target)
        else {
            panic!("expected a prepared raster");
        };
        assert_eq!((raster.width(), raster.height()), (120, 80));
        assert_eq!(pixels(&raster), pixels(&inline));
    }

    #[test]
    fn a_first_request_decodes_and_resamples_for_the_footprint() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 2))));
        let footprint = footprint(70.0, 50.0);
        let mut prep = RasterPrep::new();
        let Prepared::Ready {
            decoded: Some(decoded),
            raster,
            ..
        } = settle(&mut prep, 3, &reg, None, Target::Footprint(footprint))
        else {
            panic!("expected a decode");
        };
        assert_eq!(pixels(&decoded), pixels(&decode(&reg).unwrap()));
        let size = super::super::raster::upload_target(footprint, 300, 200).unwrap();
        let expected = prepare(&decoded, &[], size).0;
        assert_eq!(raster.map(|r| pixels(&r)), expected.map(|r| pixels(&r)));
    }

    #[test]
    fn malformed_bytes_fail_instead_of_waiting_forever() {
        let reg = Arc::new(AssetRegistration::encoded(vec![1, 2, 3, 4]));
        let mut prep = RasterPrep::new();
        assert!(matches!(
            settle(
                &mut prep,
                1,
                &reg,
                None,
                Target::Footprint(footprint(10.0, 10.0))
            ),
            Prepared::Failed
        ));
    }

    #[test]
    fn a_failed_registration_is_not_prepared_again_until_it_is_replaced() {
        let reg = Arc::new(AssetRegistration::encoded(vec![1, 2, 3, 4]));
        let target = Target::Footprint(footprint(10.0, 10.0));
        let mut prep = RasterPrep::new();
        assert!(matches!(
            settle(&mut prep, 1, &reg, None, target),
            Prepared::Failed
        ));
        assert!(prep.finished(1, &reg), "the failure stays answered");
        assert!(matches!(
            prep.request(1, &reg, None, &[], target),
            Prepared::Failed
        ));
        assert!(prep.in_flight.is_empty(), "nothing is resubmitted");
        let replaced = Arc::new(AssetRegistration::encoded(vec![5, 6, 7, 8]));
        assert!(!prep.finished(1, &replaced));
        prep.forget(1);
        assert!(
            !prep.finished(1, &reg),
            "a re-registration forgets the failure"
        );
    }

    #[test]
    fn a_replaced_registration_never_receives_the_old_raster() {
        let old = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 3))));
        let new = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 4))));
        let target = Target::Footprint(footprint(100.0, 60.0));
        let mut prep = RasterPrep::new();
        // Queue the old registration's decode, then replace it before asking again.
        let _ = prep.request(5, &old, None, &[], target);
        let Prepared::Ready {
            decoded: Some(decoded),
            ..
        } = settle(&mut prep, 5, &new, None, target)
        else {
            panic!("expected the replacement's decode");
        };
        assert_eq!(pixels(&decoded), pixels(&decode(&new).unwrap()));
    }

    #[test]
    fn a_preparation_that_panics_fails_and_frees_its_slot() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 6))));
        let target = Target::Footprint(footprint(10.0, 10.0));
        let mut prep = RasterPrep::new();
        assert!(matches!(
            settle(&mut prep, PANICKING_ASSET, &reg, None, target),
            Prepared::Failed
        ));
        assert!(prep.in_flight.is_empty());
        // The worker that caught it still prepares.
        assert!(matches!(
            settle(&mut prep, 1, &reg, None, target),
            Prepared::Ready { .. }
        ));
    }

    #[test]
    fn unclaimed_results_are_dropped_by_age_bytes_and_registration() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 7))));
        let decoded = decode(&reg).unwrap();
        let target = Target::Exact { size: (32, 32) };
        let finish = |prep: &mut RasterPrep, asset: u32| {
            let _ = prep.request(asset, &reg, Some(&decoded), &[], target);
            assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        };
        let mut prep = RasterPrep::new();
        prep.unclaimed_ttl = std::time::Duration::ZERO;
        finish(&mut prep, 1);
        finish(&mut prep, 2);
        prep.trim();
        assert_eq!(
            prep.done
                .keys()
                .map(|&(asset, _)| asset)
                .collect::<Vec<_>>(),
            vec![2],
            "only the latest batch outlives its time"
        );

        let mut prep = RasterPrep::new();
        prep.set_byte_limit(0);
        finish(&mut prep, 1);
        finish(&mut prep, 2);
        prep.trim();
        assert_eq!(
            prep.done
                .keys()
                .map(|&(asset, _)| asset)
                .collect::<Vec<_>>(),
            vec![2],
            "over budget, older results go"
        );

        prep.forget(2);
        assert!(
            prep.done.is_empty(),
            "a re-registered or removed asset drops its result"
        );
    }

    #[test]
    fn a_result_a_frame_asked_for_survives_until_it_is_claimed() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 9))));
        let decoded = decode(&reg).unwrap();
        let target = Target::Exact { size: (32, 32) };
        let mut prep = RasterPrep::new();
        prep.set_byte_limit(0);
        prep.unclaimed_ttl = std::time::Duration::ZERO;
        let _ = prep.request(1, &reg, Some(&decoded), &[], target);
        assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        assert!(prep.finished(1, &reg));
        // Another job lands, and frame housekeeping trims, before the claim.
        let _ = prep.request(2, &reg, Some(&decoded), &[], target);
        assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        prep.trim();
        assert!(
            matches!(
                prep.request(1, &reg, Some(&decoded), &[], target),
                Prepared::Ready { .. }
            ),
            "a wanted result is claimed, not re-decoded"
        );
        assert!(prep.in_flight.is_empty());
    }

    #[test]
    fn finished_preparations_nobody_collects_stay_bounded() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 5))));
        let decoded = decode(&reg).unwrap();
        let target = Target::Exact { size: (32, 32) };
        let mut prep = RasterPrep::new();
        for asset in 0..(4 * MAX_DONE as u32) {
            let _ = prep.request(asset, &reg, Some(&decoded), &[], target);
            assert!(prep.in_flight.len() <= MAX_IN_FLIGHT);
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
        prep.trim();
        assert!(prep.done.len() <= MAX_DONE);
    }
}
