//! CPU preparation of image uploads: decoding encoded bytes and resampling the
//! decoded raster to the size the next texture upload needs.
//!
//! Both are CPU work proportional to the image (a 960×640 resample measured
//! 2–20 ms, a first decode tens to hundreds), and the render thread owes the
//! display a frame every refresh. On a host with threads the work runs on a
//! small pool and the render thread only collects finished rasters; a frame
//! that finds its raster not ready keeps the texture (or placeholder) it has and
//! asks again next frame. Without threads (wasm) a request is prepared inline,
//! exactly as before.
//!
//! A prepared raster is a function of the registration (by identity) and the
//! upload target, computed by the same `prepare` both ways, so where it was
//! computed never changes a pixel.

use super::resources::pinned_assets::AssetRegistration;
use skia_safe::{sampling_options::FilterMode, Data, Image, ImageInfo, SamplingOptions};
use std::collections::HashMap;
use std::sync::Arc;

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
struct Job {
    asset: u32,
    registration: Arc<AssetRegistration>,
    source: Option<Image>,
    target: Target,
}

/// How the upload follows from the native size: its pixel size and whether it
/// carries a mip chain. Plain data, so a worker computes what the render thread
/// would.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Target {
    /// Known exactly (the source is already known).
    Exact { size: (u32, u32), mips: bool },
    /// The stepped footprint target and mip gate, known once the source is
    /// decoded.
    Footprint(crate::render::images::AssetFootprint),
}

/// A resolved upload: pixel size and mip chain.
pub(super) type Upload = ((u32, u32), bool);

impl Target {
    fn resolve(self, native_w: u32, native_h: u32) -> Option<Upload> {
        match self {
            Target::Exact { size, mips } => Some((size, mips)),
            Target::Footprint(footprint) => {
                super::raster::upload_shape(footprint, native_w, native_h)
            }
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
    upload: Option<Upload>,
    failed: bool,
}

impl Done {
    fn failed(registration: Arc<AssetRegistration>) -> Self {
        Done { registration, decoded: None, resized: None, upload: None, failed: true }
    }

    /// Estimated host bytes of the rasters this result holds.
    fn bytes(&self) -> usize {
        let raster = |image: &Image| image.width() as usize * image.height() as usize * 4;
        self.decoded.iter().chain(&self.resized).map(raster).sum()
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
    /// `raster` is what to upload — `None` meaning the source as it is.
    Ready {
        decoded: Option<Image>,
        raster: Option<Image>,
    },
}

/// Decode an encoded registration to a concrete CPU raster. A lazy image would
/// defer the decode to its first upload, back on the render thread.
pub(super) fn decode(registration: &AssetRegistration) -> Option<Image> {
    let bytes = registration.encoded_bytes()?;
    let lazy = Image::from_encoded(Data::new_copy(bytes))?;
    let raster = lazy
        .make_raster_image(None, skia_safe::image::CachingHint::Disallow)
        .unwrap_or(lazy);
    Some(raster.make_non_texture_image(None).unwrap_or(raster))
}

/// The raster an upload of `src` as `upload` sends: resampled to its size, with
/// its mip chain built here rather than inside the upload. `None` when that is
/// the source as it is.
pub(super) fn prepare(src: &Image, ((w, h), mips): Upload) -> Option<Image> {
    let resized = resize(src, w, h);
    if !mips {
        return resized;
    }
    resized
        .as_ref()
        .unwrap_or(src)
        .with_default_mipmaps()
        .or(resized)
}

/// Resample a CPU raster to `(target_w, target_h)`. `None` when the target is
/// the source size (upload the source as is) or the scale fails.
pub(super) fn resize(src: &Image, target_w: u32, target_h: u32) -> Option<Image> {
    if target_w == 0 || target_h == 0 {
        return None;
    }
    if src.width() as u32 == target_w && src.height() as u32 == target_h {
        return None;
    }
    let info = ImageInfo::new(
        (target_w as i32, target_h as i32),
        src.color_type(),
        src.alpha_type(),
        src.color_space(),
    );
    let sampling = SamplingOptions::new(FilterMode::Linear, skia_safe::MipmapMode::None);
    src.make_scaled(&info, sampling)
}

/// The asset id whose preparation panics, for the worker's unwind test.
#[cfg(test)]
const PANICKING_ASSET: u32 = u32::MAX;

/// `run`, answering a panic in decode or resample as a failed preparation, so
/// the asset resolves to its placeholder and the worker lives on.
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
    let upload = job
        .target
        .resolve(source.width() as u32, source.height() as u32);
    let resized = upload.and_then(|upload| prepare(source, upload));
    (
        job.asset,
        Done {
            registration: job.registration,
            decoded,
            resized,
            upload,
            failed: false,
        },
    )
}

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
    in_flight: HashMap<u32, Arc<AssetRegistration>>,
    done: HashMap<u32, Waiting>,
    /// Registrations whose preparation failed: answered `Failed` until re-registered.
    failed: HashMap<u32, Arc<AssetRegistration>>,
    sequence: u64,
    batch: u64,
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
        self.done.remove(&asset);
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
    pub(super) fn trim(&mut self) {
        self.collect();
        let epoch = self.epoch;
        self.epoch += 1;
        if self.done.is_empty() {
            return;
        }
        let now = std::time::Instant::now();
        let (ttl, latest) = (self.unclaimed_ttl, self.batch);
        let kept = |w: &Waiting| w.batch == latest || w.wanted == epoch;
        self.done
            .retain(|_, w| kept(w) || now.duration_since(w.since) < ttl);
        let mut bytes: usize = self.done.values().map(|w| w.done.bytes()).sum();
        let mut oldest: Vec<(u64, u32, usize)> = self
            .done
            .iter()
            .filter(|(_, w)| !kept(w))
            .map(|(&asset, w)| (w.sequence, asset, w.done.bytes()))
            .collect();
        oldest.sort_unstable();
        for (_, asset, size) in oldest {
            if self.done.len() <= MAX_DONE && bytes <= self.byte_limit {
                break;
            }
            self.done.remove(&asset);
            bytes -= size;
        }
    }

    fn collect(&mut self) {
        let finished = self.pool.finished();
        self.take(finished);
    }

    fn take(&mut self, finished: Vec<(u32, Done)>) {
        if finished.is_empty() {
            return;
        }
        self.batch += 1;
        let since = std::time::Instant::now();
        for (asset, done) in finished {
            if self
                .in_flight
                .get(&asset)
                .is_some_and(|reg| Arc::ptr_eq(reg, &done.registration))
            {
                self.in_flight.remove(&asset);
            }
            self.sequence += 1;
            let waiting = Waiting {
                sequence: self.sequence,
                batch: self.batch,
                since,
                wanted: u64::MAX,
                done,
            };
            self.done.insert(asset, waiting);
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
        self.done.get_mut(&asset).is_some_and(|w| {
            let current = Arc::ptr_eq(&w.done.registration, registration);
            if current {
                (w.wanted, w.since) = (epoch, now);
            }
            current
        })
    }

    fn has_failed(&self, asset: u32, registration: &Arc<AssetRegistration>) -> bool {
        self.failed.get(&asset).is_some_and(|reg| Arc::ptr_eq(reg, registration))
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

    /// Hold a claimed raster the upload budget turned away until a frame asks for `upload` again.
    pub(super) fn keep(
        &mut self,
        asset: u32,
        registration: &Arc<AssetRegistration>,
        raster: Image,
        upload: Upload,
    ) {
        self.sequence += 1;
        let done = Done {
            registration: registration.clone(),
            decoded: None,
            resized: Some(raster),
            upload: Some(upload),
            failed: false,
        };
        let waiting = Waiting {
            sequence: self.sequence,
            batch: self.batch,
            since: std::time::Instant::now(),
            wanted: self.epoch,
            done,
        };
        self.done.insert(asset, waiting);
    }

    /// The raster to upload for `asset` at `target`, from `source` (decoded
    /// first when `None`). Submits the work when nothing for it is running.
    pub(super) fn request(
        &mut self,
        asset: u32,
        registration: &Arc<AssetRegistration>,
        source: Option<&Image>,
        target: Target,
    ) -> Prepared {
        self.collect();
        if self.has_failed(asset, registration) {
            return Prepared::Failed;
        }
        if let Some(Waiting { done, .. }) = self.done.remove(&asset) {
            if Arc::ptr_eq(&done.registration, registration) {
                if done.failed {
                    self.failed.insert(asset, done.registration);
                    return Prepared::Failed;
                }
                let native = source
                    .or(done.decoded.as_ref())
                    .map(|src| (src.width() as u32, src.height() as u32));
                let fits = native.is_some_and(|(w, h)| target.resolve(w, h) == done.upload);
                if fits {
                    return Prepared::Ready {
                        decoded: done.decoded,
                        raster: done.resized,
                    };
                }
                if source.is_none() {
                    if let Some(decoded) = done.decoded {
                        return Prepared::Decoded(decoded);
                    }
                }
            }
        }
        if self
            .in_flight
            .get(&asset)
            .is_some_and(|reg| Arc::ptr_eq(reg, registration))
        {
            return Prepared::Pending;
        }
        if self.in_flight.len() >= MAX_IN_FLIGHT {
            return Prepared::Pending;
        }
        let job = Job {
            asset,
            registration: registration.clone(),
            source: source.cloned(),
            target,
        };
        match self.pool.submit(job) {
            Ok(()) => {
                self.in_flight.insert(asset, registration.clone());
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
                    }
                }
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod pool {
    use super::{run_guarded, Done, Job};
    use std::sync::{mpsc, Arc, Mutex};

    pub(super) struct Pool {
        jobs: Option<mpsc::Sender<Job>>,
        results: mpsc::Receiver<(u32, Done)>,
        result_tx: mpsc::Sender<(u32, Done)>,
        started: bool,
    }

    impl Pool {
        pub(super) fn new() -> Self {
            let (result_tx, results) = mpsc::channel();
            Self {
                jobs: None,
                results,
                result_tx,
                started: false,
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
            if !self.started {
                self.start();
            }
            match &self.jobs {
                Some(tx) => tx.send(job).map_err(|e| e.0),
                None => Err(job),
            }
        }

        pub(super) fn finished(&mut self) -> Vec<(u32, Done)> {
            self.results.try_iter().collect()
        }

        /// Block until a result arrives (or `timeout`), then take every one waiting.
        pub(super) fn wait(&mut self, timeout: std::time::Duration) -> Vec<(u32, Done)> {
            match self.results.recv_timeout(timeout) {
                Ok(first) => std::iter::once(first).chain(self.results.try_iter()).collect(),
                Err(_) => Vec::new(),
            }
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod pool {
    use super::{Done, Job};

    pub(super) struct Pool;

    impl Pool {
        pub(super) fn new() -> Self {
            Pool
        }
        pub(super) fn submit(&mut self, job: Job) -> Result<(), Job> {
            Err(job)
        }
        pub(super) fn finished(&mut self) -> Vec<(u32, Done)> {
            Vec::new()
        }
        pub(super) fn wait(&mut self, _: std::time::Duration) -> Vec<(u32, Done)> {
            Vec::new()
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

    fn pixels(image: &Image) -> Vec<u8> {
        let info = ImageInfo::new_n32_premul((image.width(), image.height()), None);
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
            match prep.request(asset, reg, source, target) {
                Prepared::Pending => std::thread::sleep(std::time::Duration::from_millis(1)),
                other => return other,
            }
        }
        panic!("preparation never finished");
    }

    #[test]
    fn a_prepared_raster_is_the_inline_resample_pixel_for_pixel() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 1))));
        let decoded = decode(&reg).expect("decodes");
        let upload = ((120, 80), true);
        let inline = prepare(&decoded, upload).expect("resampled");
        let mut prep = RasterPrep::new();
        let target = Target::Exact {
            size: upload.0,
            mips: upload.1,
        };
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
        } = settle(&mut prep, 3, &reg, None, Target::Footprint(footprint))
        else {
            panic!("expected a decode");
        };
        assert_eq!(pixels(&decoded), pixels(&decode(&reg).unwrap()));
        let shape = super::super::raster::upload_shape(footprint, 300, 200).unwrap();
        let expected = prepare(&decoded, shape);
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
        assert!(matches!(settle(&mut prep, 1, &reg, None, target), Prepared::Failed));
        assert!(prep.finished(1, &reg), "the failure stays answered");
        assert!(matches!(prep.request(1, &reg, None, target), Prepared::Failed));
        assert!(prep.in_flight.is_empty(), "nothing is resubmitted");
        let replaced = Arc::new(AssetRegistration::encoded(vec![5, 6, 7, 8]));
        assert!(!prep.finished(1, &replaced));
        prep.forget(1);
        assert!(!prep.finished(1, &reg), "a re-registration forgets the failure");
    }

    #[test]
    fn a_replaced_registration_never_receives_the_old_raster() {
        let old = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 3))));
        let new = Arc::new(AssetRegistration::encoded(png(&photo(300, 200, 4))));
        let target = Target::Footprint(footprint(100.0, 60.0));
        let mut prep = RasterPrep::new();
        // Queue the old registration's decode, then replace it before asking again.
        let _ = prep.request(5, &old, None, target);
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
        let target = Target::Exact { size: (32, 32), mips: false };
        let finish = |prep: &mut RasterPrep, asset: u32| {
            let _ = prep.request(asset, &reg, Some(&decoded), target);
            assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        };
        let mut prep = RasterPrep::new();
        prep.unclaimed_ttl = std::time::Duration::ZERO;
        finish(&mut prep, 1);
        finish(&mut prep, 2);
        prep.trim();
        assert_eq!(prep.done.keys().copied().collect::<Vec<_>>(), vec![2], "only the latest batch outlives its time");

        let mut prep = RasterPrep::new();
        prep.set_byte_limit(0);
        finish(&mut prep, 1);
        finish(&mut prep, 2);
        prep.trim();
        assert_eq!(prep.done.keys().copied().collect::<Vec<_>>(), vec![2], "over budget, older results go");

        prep.forget(2);
        assert!(prep.done.is_empty(), "a re-registered or removed asset drops its result");
    }

    #[test]
    fn a_result_a_frame_asked_for_survives_until_it_is_claimed() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 9))));
        let decoded = decode(&reg).unwrap();
        let target = Target::Exact { size: (32, 32), mips: false };
        let mut prep = RasterPrep::new();
        prep.set_byte_limit(0);
        prep.unclaimed_ttl = std::time::Duration::ZERO;
        let _ = prep.request(1, &reg, Some(&decoded), target);
        assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        assert!(prep.finished(1, &reg));
        // Another job lands, and frame housekeeping trims, before the claim.
        let _ = prep.request(2, &reg, Some(&decoded), target);
        assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
        prep.trim();
        assert!(
            matches!(prep.request(1, &reg, Some(&decoded), target), Prepared::Ready { .. }),
            "a wanted result is claimed, not re-decoded"
        );
        assert!(prep.in_flight.is_empty());
    }

    #[test]
    fn finished_preparations_nobody_collects_stay_bounded() {
        let reg = Arc::new(AssetRegistration::encoded(png(&photo(64, 64, 5))));
        let decoded = decode(&reg).unwrap();
        let target = Target::Exact {
            size: (32, 32),
            mips: false,
        };
        let mut prep = RasterPrep::new();
        for asset in 0..(4 * MAX_DONE as u32) {
            let _ = prep.request(asset, &reg, Some(&decoded), target);
            assert!(prep.in_flight.len() <= MAX_IN_FLIGHT);
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
        prep.trim();
        assert!(prep.done.len() <= MAX_DONE);
    }
}
