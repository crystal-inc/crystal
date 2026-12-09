//! Image preparation on a service that keeps the decoded sources itself: the
//! web host's worker, which runs this same crate.
//!
//! The canvas side (`Client`, the wasm `Pool`) turns each job into a fixed
//! record the host drains after a frame (`take_jobs`) and posts to the worker
//! with the registration's encoded bytes, once per registration. The worker
//! side (`service_*`) decodes and resamples exactly as a native pool thread
//! does (`run_guarded`), keeps the decoded source and its halvings for the next
//! job, and answers the raster to upload. The host hands that back
//! (`complete`), and the next request finds it as it would a native result.
//!
//! The decoded source never comes back: the canvas keeps only what it uploads
//! and the source's native size, so a photo costs the main thread no decode,
//! no resample and no copy of its full pixels. Exports decode on their own
//! (`raster::export_raster`).

use super::{run_guarded, Done, Job, Target};
use crate::render::engine::resources::pinned_assets::AssetRegistration;
use crate::render::images::AssetFootprint;
use skia_safe::{ColorSpace, ColorType, Data, Image, ImageInfo};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

/// Words in a job record: `[ticket, asset, serial low, serial high, bytes
/// pointer, bytes length, target kind, target × 7, bytes pointer high, 0]`.
/// The pointer's high word is 0 in wasm32 and only a native test reads it.
pub const JOB_WORDS: usize = 16;

/// Decoded sources the worker keeps for later jobs, least recently used
/// dropped first. A dropped one is decoded again from its bytes. A quarter of
/// the 2 GiB a wasm32 heap can grow to, which also holds every registration's
/// encoded bytes, the decode in progress and its result.
const SERVICE_DECODED_BYTES: usize = 512 << 20;

fn encode_target(target: Target) -> [u32; 8] {
    match target {
        Target::Exact { size } => [0, size.0, size.1, 0, 0, 0, 0, 0],
        Target::Footprint(f) => [
            1,
            f.max_w.to_bits(),
            f.max_h.to_bits(),
            f.min_w.to_bits(),
            f.min_h.to_bits(),
            u32::from(f.atlas),
            0,
            0,
        ],
        Target::Region { region, size } => [
            2, region[0], region[1], region[2], region[3], size.0, size.1, 0,
        ],
    }
}

fn decode_target(words: &[u32]) -> Option<Target> {
    match words.first()? {
        0 => Some(Target::Exact {
            size: (words[1], words[2]),
        }),
        1 => Some(Target::Footprint(AssetFootprint {
            max_w: f32::from_bits(words[1]),
            max_h: f32::from_bits(words[2]),
            min_w: f32::from_bits(words[3]),
            min_h: f32::from_bits(words[4]),
            atlas: words[5] != 0,
        })),
        2 => Some(Target::Region {
            region: [words[1], words[2], words[3], words[4]],
            size: (words[5], words[6]),
        }),
        _ => None,
    }
}

/// A prepared raster as bytes: `[native w, native h, w, h, opaque, colour
/// space length]` (little-endian u32), the serialized colour space padded to
/// four bytes, then the RGBA8 pixels, premultiplied unless opaque. Without an
/// image, `w` and `h` are 0: the job prepared nothing to upload, as an inline
/// one answers `raster: None`.
fn encode_result(image: Option<&Image>, native: (u32, u32)) -> Option<Vec<u8>> {
    let Some(image) = image else {
        let mut out = Vec::with_capacity(24);
        for word in [native.0, native.1, 0, 0, 0, 0] {
            out.extend_from_slice(&word.to_le_bytes());
        }
        return Some(out);
    };
    let (w, h) = (image.width() as u32, image.height() as u32);
    let opaque = image.alpha_type() == skia_safe::AlphaType::Opaque;
    let space = image.color_space().map(|cs| cs.serialize());
    let space = space.as_ref().map_or(&[][..], |d| d.as_bytes());
    let info = info((w, h), opaque, image.color_space());
    let mut out = Vec::with_capacity(24 + space.len() + 3 + (w * h * 4) as usize);
    for word in [
        native.0,
        native.1,
        w,
        h,
        u32::from(opaque),
        space.len() as u32,
    ] {
        out.extend_from_slice(&word.to_le_bytes());
    }
    out.extend_from_slice(space);
    out.resize(out.len().next_multiple_of(4), 0);
    let start = out.len();
    out.resize(start + (w * h * 4) as usize, 0);
    image
        .read_pixels(
            &info,
            &mut out[start..],
            w as usize * 4,
            (0, 0),
            skia_safe::image::CachingHint::Disallow,
        )
        .then_some(out)
}

fn decode_result(data: &Data) -> Option<(Option<Image>, (u32, u32))> {
    let bytes = data.as_bytes();
    let word = |i: usize| -> Option<u32> {
        Some(u32::from_le_bytes(
            bytes.get(i * 4..i * 4 + 4)?.try_into().ok()?,
        ))
    };
    let native = (word(0)?, word(1)?);
    let (w, h) = (word(2)?, word(3)?);
    if w == 0 || h == 0 {
        return Some((None, native));
    }
    let opaque = word(4)? != 0;
    let space_len = word(5)? as usize;
    let space = bytes.get(24..24 + space_len)?;
    let space = (!space.is_empty()).then(|| ColorSpace::deserialize(Data::new_copy(space)));
    let start = (24 + space_len).next_multiple_of(4);
    let length = (w as usize) * (h as usize) * 4;
    bytes.get(start..start + length)?;
    // The image shares the answer's bytes rather than copying them.
    let image = skia_safe::images::raster_from_data(
        &info((w, h), opaque, space),
        Data::new_subset(data, start, length),
        w as usize * 4,
    )?;
    Some((Some(image), native))
}

fn info((w, h): (u32, u32), opaque: bool, space: Option<ColorSpace>) -> ImageInfo {
    let alpha = if opaque {
        skia_safe::AlphaType::Opaque
    } else {
        skia_safe::AlphaType::Premul
    };
    ImageInfo::new((w as i32, h as i32), ColorType::RGBA8888, alpha, space)
}

// ---------------------------------------------------------------------------
// The canvas side.

struct Pending {
    pool: u32,
    asset: u32,
    registration: Arc<AssetRegistration>,
    target: Target,
}

#[derive(Default)]
struct Hub {
    enabled: bool,
    next_ticket: u32,
    next_pool: u32,
    outbox: Vec<u32>,
    retired: Vec<u32>,
    waiting: HashMap<u32, Pending>,
    finished: Vec<(u32, u32, Done)>,
}

thread_local! {
    static HUB: RefCell<Hub> = RefCell::new(Hub::default());
}

/// Hand preparations to the host's worker (`on`), or prepare them where the
/// pool runs (inline, or on the native threads). Jobs already handed over still
/// complete. Only the web host turns it on, and tests of the canvas side.
pub fn enable(on: bool) {
    HUB.with_borrow_mut(|hub| hub.enabled = on);
}

/// The job records posted since the last call (`JOB_WORDS` each). A record's
/// bytes pointer stays valid until its ticket completes.
pub fn take_jobs() -> Vec<u32> {
    HUB.with_borrow_mut(|hub| std::mem::take(&mut hub.outbox))
}

/// Serials of registrations gone since the last call, as low/high word pairs:
/// the worker can let their sources go.
pub fn take_retired() -> Vec<u32> {
    HUB.with_borrow_mut(|hub| std::mem::take(&mut hub.retired))
}

/// A registration is gone (`AssetRegistration`'s drop, on wasm only).
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn retire(serial: u64) {
    HUB.with_borrow_mut(|hub| {
        if hub.enabled {
            hub.retired.extend([serial as u32, (serial >> 32) as u32]);
        }
    });
}

/// The worker answered `ticket`: the result bytes (`encode_result`), or `None`
/// when its bytes do not decode.
pub fn complete(ticket: u32, result: Option<Data>) {
    let result = result.as_ref().map(decode_result);
    finish(ticket, |pending| match result {
        Some(Some((image, native))) => Done {
            registration: pending.registration,
            decoded: None,
            resized: image,
            levels: Vec::new(),
            upload: pending.target.resolve(native.0, native.1),
            region: pending.target.region(),
            native: Some(native),
            failed: false,
        },
        _ => Done::failed(pending.registration),
    });
}

/// `ticket` will get no answer (the worker is gone): hand it back unprepared,
/// so the next frame asks for it again and, with the worker off, prepares it
/// inline.
pub fn abandon(ticket: u32) {
    finish(ticket, |pending| Done {
        registration: pending.registration,
        decoded: None,
        resized: None,
        levels: Vec::new(),
        upload: None,
        region: pending.target.region(),
        native: None,
        failed: false,
    });
}

/// Prepare here, now, every job still handed over, for a caller that cannot
/// wait for the worker (a synchronous settle on the web). Their records leave
/// the outbox, and a later answer from the worker finds nothing waiting.
pub fn finish_here() {
    let pending: Vec<(u32, Pending)> = HUB.with_borrow_mut(|hub| {
        let pending: Vec<_> = hub.waiting.drain().collect();
        hub.outbox.clear();
        pending
    });
    for (_, pending) in pending {
        let (pool, asset) = (pending.pool, pending.asset);
        let (_, mut done) = run_guarded(Job {
            asset,
            registration: pending.registration,
            source: None,
            levels: Vec::new(),
            target: pending.target,
        });
        // The canvas keeps only what it uploads, never the decoded source.
        if let Some(decoded) = done.decoded.take() {
            if done.upload.is_some() {
                done.resized.get_or_insert(decoded);
            }
        }
        HUB.with_borrow_mut(|hub| hub.finished.push((pool, asset, done)));
    }
}

fn finish(ticket: u32, done: impl FnOnce(Pending) -> Done) {
    HUB.with_borrow_mut(|hub| {
        let Some(pending) = hub.waiting.remove(&ticket) else {
            return;
        };
        let (pool, asset) = (pending.pool, pending.asset);
        hub.finished.push((pool, asset, done(pending)));
    });
}

/// One `RasterPrep`'s handle on the hub.
pub(crate) struct Client {
    id: u32,
}

impl Client {
    pub(crate) fn new() -> Self {
        let id = HUB.with_borrow_mut(|hub| {
            hub.next_pool += 1;
            hub.next_pool
        });
        Self { id }
    }

    /// Post `job` to the worker; hands it back when there is none, or when its
    /// registration has no encoded bytes to send.
    pub(super) fn submit(&mut self, job: Job) -> Result<(), Job> {
        HUB.with_borrow_mut(|hub| {
            let bytes = match job.registration.encoded_bytes() {
                Some(bytes) if hub.enabled => bytes,
                _ => return Err(job),
            };
            hub.next_ticket = hub.next_ticket.wrapping_add(1);
            let ticket = hub.next_ticket;
            let serial = job.registration.serial();
            hub.outbox.extend([
                ticket,
                job.asset,
                serial as u32,
                (serial >> 32) as u32,
                bytes.as_ptr() as usize as u32,
                bytes.len() as u32,
            ]);
            hub.outbox.extend(encode_target(job.target));
            hub.outbox
                .extend([((bytes.as_ptr() as usize as u64) >> 32) as u32, 0]);
            hub.waiting.insert(
                ticket,
                Pending {
                    pool: self.id,
                    asset: job.asset,
                    registration: job.registration,
                    target: job.target,
                },
            );
            Ok(())
        })
    }

    pub(super) fn finished(&mut self) -> Vec<(u32, Done)> {
        HUB.with_borrow_mut(|hub| {
            let (mine, rest) = std::mem::take(&mut hub.finished)
                .into_iter()
                .partition::<Vec<_>, _>(|(pool, ..)| *pool == self.id);
            hub.finished = rest;
            mine.into_iter()
                .map(|(_, asset, done)| (asset, done))
                .collect()
        })
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        let id = self.id;
        HUB.with_borrow_mut(|hub| {
            hub.waiting.retain(|_, p| p.pool != id);
            hub.finished.retain(|(pool, ..)| *pool != id);
            // A record not yet taken points at bytes its registration, now
            // possibly gone, owned: drop the records of tickets nobody waits for.
            let waiting = &hub.waiting;
            let records: Vec<u32> = hub
                .outbox
                .chunks_exact(JOB_WORDS)
                .filter(|record| waiting.contains_key(&record[0]))
                .flatten()
                .copied()
                .collect();
            hub.outbox = records;
        });
    }
}

// ---------------------------------------------------------------------------
// The worker side.

struct Held {
    registration: Arc<AssetRegistration>,
    decoded: Option<Image>,
    levels: Vec<Image>,
    used: u64,
}

#[derive(Default)]
struct Store {
    sources: HashMap<u64, Held>,
    clock: u64,
}

thread_local! {
    static STORE: RefCell<Store> = RefCell::new(Store::default());
}

/// Whether the worker holds the bytes of registration `serial`.
pub fn service_has(serial: u64) -> bool {
    STORE.with_borrow(|store| store.sources.contains_key(&serial))
}

/// Keep the encoded `bytes` of registration `serial` for its jobs.
pub fn service_put(serial: u64, bytes: Vec<u8>) {
    STORE.with_borrow_mut(|store| {
        store.sources.entry(serial).or_insert_with(|| Held {
            registration: Arc::new(AssetRegistration::encoded(bytes)),
            decoded: None,
            levels: Vec::new(),
            used: 0,
        });
    });
}

/// Registration `serial` is gone: drop its bytes and decoded source.
pub fn service_forget(serial: u64) {
    STORE.with_borrow_mut(|store| {
        store.sources.remove(&serial);
    });
}

/// Run the job `record` (`JOB_WORDS`) describes, against the source it names
/// (`service_put` first). Answers the result bytes for `complete` (without an
/// image when it prepares nothing), or `None` when the source is unknown or
/// does not decode.
pub fn service_run(record: &[u32]) -> Option<Vec<u8>> {
    if record.len() < JOB_WORDS {
        return None;
    }
    let asset = record[1];
    let serial = u64::from(record[2]) | (u64::from(record[3]) << 32);
    let target = decode_target(&record[6..14])?;
    let (registration, source, levels) = STORE.with_borrow_mut(|store| {
        // Make room before this job decodes, not only after it.
        trim(store, serial);
        store.clock += 1;
        let clock = store.clock;
        let held = store.sources.get_mut(&serial)?;
        held.used = clock;
        Some((
            held.registration.clone(),
            held.decoded.clone(),
            held.levels.clone(),
        ))
    })?;
    let (_, done) = run_guarded(Job {
        asset,
        registration,
        source,
        levels,
        target,
    });
    if done.failed {
        return None;
    }
    let native = done.native?;
    let image = STORE.with_borrow_mut(|store| {
        let held = store.sources.get_mut(&serial)?;
        if let Some(decoded) = done.decoded {
            held.decoded = Some(decoded);
            held.levels.clear();
        }
        if done.levels.len() > held.levels.len() {
            held.levels = done.levels;
        }
        // No resample means the source itself is the upload, unless there is
        // nothing to upload, or the region was empty.
        let whole = done.upload.is_some() && done.region.is_none();
        let image = done
            .resized
            .or_else(|| whole.then(|| held.decoded.clone()).flatten());
        trim(store, serial);
        Some(image)
    })?;
    encode_result(image.as_ref(), native)
}

/// Hold the decoded sources to `SERVICE_DECODED_BYTES`, dropping the least
/// recently used first, never `keep`'s.
fn trim(store: &mut Store, keep: u64) {
    let bytes = |held: &Held| {
        held.decoded
            .iter()
            .chain(&held.levels)
            .map(|i| i.width() as usize * i.height() as usize * 4)
            .sum::<usize>()
    };
    let mut total: usize = store.sources.values().map(bytes).sum();
    if total <= SERVICE_DECODED_BYTES {
        return;
    }
    let mut oldest: Vec<(u64, u64)> = store
        .sources
        .iter()
        .filter(|(serial, held)| **serial != keep && held.decoded.is_some())
        .map(|(serial, held)| (held.used, *serial))
        .collect();
    oldest.sort_unstable();
    for (_, serial) in oldest {
        if total <= SERVICE_DECODED_BYTES {
            break;
        }
        if let Some(held) = store.sources.get_mut(&serial) {
            total -= bytes(held);
            held.decoded = None;
            held.levels.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::engine::raster_prep::RasterPrep;
    use skia_safe::{surfaces, Color, EncodedImageFormat};

    fn photo_png(w: i32, h: i32) -> Vec<u8> {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("surface");
        let canvas = surface.canvas();
        canvas.clear(Color::from_rgb(30, 140, 220));
        let mut paint = skia_safe::Paint::default();
        paint.set_color(Color::from_rgb(240, 200, 20));
        canvas.draw_rect(
            skia_safe::Rect::from_xywh(0.0, 0.0, w as f32 / 2.0, h as f32),
            &paint,
        );
        surface
            .image_snapshot()
            .encode(None, EncodedImageFormat::PNG, 100)
            .expect("png")
            .as_bytes()
            .to_vec()
    }

    /// Stand in for the host: post every job to the service, the bytes first
    /// when it lacks them, and hand each answer back. The host reads the bytes
    /// at the record's pointer; a native test hands over `registration`'s.
    fn pump(registration: &AssetRegistration) {
        let jobs = take_jobs();
        for record in jobs.chunks_exact(JOB_WORDS) {
            let serial = u64::from(record[2]) | (u64::from(record[3]) << 32);
            let bytes = registration.encoded_bytes().expect("encoded");
            assert_eq!(serial, registration.serial());
            assert_eq!(record[5] as usize, bytes.len());
            if !service_has(serial) {
                service_put(serial, bytes.to_vec());
            }
            let answer = service_run(record);
            complete(record[0], answer.as_deref().map(Data::new_copy));
        }
    }

    /// A preparation the worker makes is the one a native pool thread makes,
    /// pixel for pixel, and leaves the decoded source with the worker: the
    /// canvas gets the raster and the native size only.
    #[test]
    fn a_worker_prepares_what_a_pool_thread_does_and_keeps_the_source() {
        enable(true);
        let registration = Arc::new(AssetRegistration::encoded(photo_png(400, 300)));
        let mut client = Client::new();
        let target = Target::Exact { size: (100, 75) };
        let job = Job {
            asset: 5,
            registration: registration.clone(),
            source: None,
            levels: Vec::new(),
            target,
        };
        assert!(client.submit(job).is_ok());
        pump(&registration);
        let mut finished = client.finished();
        assert_eq!(finished.len(), 1);
        let (asset, done) = finished.remove(0);
        assert_eq!(asset, 5);
        assert!(done.decoded.is_none(), "the source stays with the worker");
        assert_eq!(done.native, Some((400, 300)));
        let (_, local) = run_guarded(Job {
            asset: 5,
            registration,
            source: None,
            levels: Vec::new(),
            target,
        });
        let pixels = |image: &Image| {
            let info = ImageInfo::new_n32_premul((image.width(), image.height()), None);
            let mut px = vec![0u8; (image.width() * image.height() * 4) as usize];
            assert!(image.read_pixels(
                &info,
                &mut px,
                image.width() as usize * 4,
                (0, 0),
                skia_safe::image::CachingHint::Allow
            ));
            px
        };
        assert_eq!(
            pixels(done.resized.as_ref().expect("raster")),
            pixels(local.resized.as_ref().expect("raster"))
        );
        enable(false);
        let _ = RasterPrep::new();
    }

    #[test]
    fn a_result_round_trips_with_its_native_size_and_alpha() {
        let mut surface = surfaces::raster_n32_premul((7, 5)).expect("surface");
        surface.canvas().clear(Color::from_argb(128, 255, 0, 0));
        let image = surface.image_snapshot();
        let bytes = encode_result(Some(&image), (70, 50)).expect("encoded");
        let (back, native) = decode_result(&Data::new_copy(&bytes)).expect("decoded");
        let back = back.expect("an image");
        assert_eq!(native, (70, 50));
        assert_eq!((back.width(), back.height()), (7, 5));
        assert_eq!(back.alpha_type(), skia_safe::AlphaType::Premul);

        let nothing = encode_result(None, (70, 50)).expect("encoded");
        assert_eq!(
            decode_result(&Data::new_copy(&nothing)).map(|(i, n)| (i.is_none(), n)),
            Some((true, (70, 50)))
        );
    }

    /// A region outside the source prepares nothing, as inline: the answer
    /// carries the native size and no raster, and the asset is not failed.
    #[test]
    fn an_empty_region_answers_nothing_rather_than_the_whole_source() {
        let bytes = photo_png(400, 300);
        service_put(77, bytes);
        let mut record = vec![0u32; JOB_WORDS];
        record[2] = 77;
        record[6..14].copy_from_slice(&encode_target(Target::Region {
            region: [500, 500, 600, 600],
            size: (50, 50),
        }));
        let answer = service_run(&record).expect("an answer");
        let (image, native) = decode_result(&Data::new_copy(&answer)).expect("decoded");
        assert!(image.is_none(), "no raster, never the whole decode");
        assert_eq!(native, (400, 300));
        service_forget(77);
    }

    /// A synchronous settle cannot wait for the worker: what is still handed
    /// over is prepared here, its record leaves the outbox, the canvas keeps
    /// only the raster, and the worker's late answer changes nothing.
    #[test]
    fn a_settle_prepares_what_the_worker_still_owes_here() {
        enable(true);
        let registration = Arc::new(AssetRegistration::encoded(photo_png(400, 300)));
        let mut prep = RasterPrep::new();
        let target = Target::Exact { size: (100, 75) };
        assert!(matches!(
            prep.request(4, &registration, None, &[], target),
            super::super::Prepared::Pending
        ));
        finish_here();
        assert!(take_jobs().is_empty(), "nothing left to post");
        assert!(matches!(
            prep.request(4, &registration, None, &[], target),
            super::super::Prepared::Ready {
                raster: Some(_),
                decoded: None,
                native: Some((400, 300)),
                ..
            }
        ));
        complete(1, None);
        enable(false);
    }

    /// A pool that goes away takes its records with it: none is posted later
    /// pointing at bytes its registration no longer holds.
    #[test]
    fn a_dropped_pool_leaves_no_record_behind() {
        enable(true);
        let registration = Arc::new(AssetRegistration::encoded(photo_png(40, 30)));
        let mut kept = Client::new();
        let mut dropped = Client::new();
        let job = |asset| Job {
            asset,
            registration: registration.clone(),
            source: None,
            levels: Vec::new(),
            target: Target::Exact { size: (10, 10) },
        };
        assert!(kept.submit(job(1)).is_ok());
        assert!(dropped.submit(job(2)).is_ok());
        drop(dropped);
        let jobs = take_jobs();
        assert_eq!(jobs.len(), JOB_WORDS);
        assert_eq!(jobs[1], 1, "only the live pool's record");
        drop(kept);
        enable(false);
    }

    /// A job the worker will never answer is handed back and prepared again,
    /// by the pool once the worker is off, instead of waiting forever.
    #[test]
    fn an_abandoned_job_is_prepared_again_without_the_worker() {
        enable(true);
        let registration = Arc::new(AssetRegistration::encoded(photo_png(400, 300)));
        let mut prep = RasterPrep::new();
        let target = Target::Exact { size: (100, 75) };
        assert!(matches!(
            prep.request(9, &registration, None, &[], target),
            super::super::Prepared::Pending
        ));
        let jobs = take_jobs();
        assert_eq!(jobs.len(), JOB_WORDS);
        enable(false);
        abandon(jobs[0]);
        let mut ready = false;
        for _ in 0..200 {
            match prep.request(9, &registration, None, &[], target) {
                super::super::Prepared::Ready { raster, .. } => {
                    ready = raster.is_some();
                    break;
                }
                super::super::Prepared::Failed => panic!("an abandoned job is not a failure"),
                _ => {
                    prep.wait_idle(std::time::Duration::from_millis(50));
                }
            }
        }
        assert!(ready, "prepared again without the worker");
        assert!(
            take_jobs().is_empty(),
            "nothing handed to a worker that is off"
        );
    }

    #[test]
    fn every_target_round_trips_through_a_record() {
        for target in [
            Target::Exact { size: (12, 34) },
            Target::Footprint(AssetFootprint {
                max_w: 640.5,
                max_h: 480.25,
                min_w: 10.0,
                min_h: 8.0,
                atlas: false,
            }),
            Target::Region {
                region: [1, 2, 300, 400],
                size: (150, 200),
            },
        ] {
            assert_eq!(decode_target(&encode_target(target)), Some(target));
        }
    }
}
