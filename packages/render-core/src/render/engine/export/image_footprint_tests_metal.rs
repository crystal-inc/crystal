//! An export's image cost follows what the export DRAWS: each image is decoded
//! and retained at the device size it is painted at in this export (never above
//! its native size), images outside a region are not prepared at all, and an
//! image that still cannot fit is painted as a placeholder and reported rather
//! than failing the whole export.

use super::*;

use crate::render::{FrameType, InstantClock, RenderState};
use crate::scene::paint_data::{ImageFit, ImageRef};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

fn state() -> Option<RenderState> {
    let state = crate::testing::offscreen_state(8, 8)?;
    Some(state)
}

fn image_node(id: u32, asset_id: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind: Kind::Image,
        x,
        y,
        w,
        h,
        image: Some(ImageRef {
            asset_id,
            fit: ImageFit::Fill,
            ..ImageRef::default()
        }),
        ..Shape::default()
    }
}

/// A 720 × 450 page preview at scale 0.1: the world rect (0, 0)–(7200, 4500).
fn preview_request() -> RegionExportRequest {
    RegionExportRequest {
        viewport_x: 0.0,
        viewport_y: 0.0,
        scale: 0.1,
        width: 720.0,
        height: 450.0,
        dpr: 1.0,
        background_rgb: 0xffffff,
    }
}

pub(super) fn drain(state: &mut RenderState, id: ExportRequestId) -> ExportOutcome {
    let clock = InstantClock::default();
    for _ in 0..100_000 {
        if state.export_step(8.0, &clock) == FrameType::Full
            && !matches!(
                state.export_status(id),
                ExportStatus::Queued | ExportStatus::Active
            )
        {
            break;
        }
    }
    state.take_export_outcome(id).expect("export terminalized")
}

fn pixel(bytes: &[u8], x: i32, y: i32) -> [u8; 4] {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode export");
    let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut out = [0u8; 4];
    assert!(image.read_pixels(&info, &mut out, 4, (x, y), CachingHint::Allow));
    out
}

const PHOTO_W: u32 = 2000;
const PHOTO_H: u32 = 1500;

fn photo_rgba(rgba: [u8; 4]) -> Vec<u8> {
    rgba.repeat((PHOTO_W * PHOTO_H) as usize)
}

fn encoded_photo(rgba: [u8; 4]) -> Vec<u8> {
    let info = ImageInfo::new(
        (PHOTO_W as i32, PHOTO_H as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let pixels = photo_rgba(rgba);
    let image =
        skia_safe::images::raster_from_data(&info, Data::new_copy(&pixels), (PHOTO_W * 4) as usize)
            .expect("raster");
    image
        .encode(None, skia_safe::EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

/// Eight 2000 × 1500 photos laid out on a page, each drawn at 160 × 120 device
/// pixels in a 720 × 450 preview. Charged at full resolution (×2 for a pixel
/// registration) they need ~192 MiB against a 128 MiB budget, so the whole
/// preview used to fail; drawn at their size they need ~600 KiB.
#[test]
fn a_page_of_large_photos_exports_at_the_size_it_draws_them() {
    for encoded in [false, true] {
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let png = encoded.then(|| encoded_photo([0, 128, 255, 255]));
        for index in 0..8u32 {
            let asset = 100 + index;
            match &png {
                Some(bytes) => state.register_asset(asset, bytes.clone()),
                None => state.register_asset_rgba(
                    asset,
                    photo_rgba([0, 128, 255, 255]),
                    PHOTO_W,
                    PHOTO_H,
                ),
            }
            let x = (index % 4) as f32 * 1800.0;
            let y = (index / 4) as f32 * 2000.0;
            state
                .pool
                .upsert(image_node(10 + index, asset, x, y, 1600.0, 1200.0));
        }
        crate::metrics::reset_frame_metrics();
        let id = state
            .begin_region_export_with_format(preview_request(), RegionExportFormat::TransparentPng);
        let artifact = match drain(&mut state, id) {
            ExportOutcome::Completed(artifact) => artifact,
            outcome => panic!("encoded {encoded}: preview failed with {outcome:?}"),
        };
        assert!(
            artifact.images_omitted.is_empty(),
            "encoded {encoded}: {:?}",
            artifact.images_omitted
        );
        // The centre of the first photo, drawn at (0..160, 0..120).
        assert_eq!(
            pixel(&artifact.bytes, 80, 60),
            [0, 128, 255, 255],
            "encoded {encoded}"
        );
        // Between photos the page stays transparent.
        assert_eq!(pixel(&artifact.bytes, 170, 60)[3], 0, "encoded {encoded}");
    }
}

/// An image whose decode can never fit is painted as a placeholder and reported
/// on the artifact; the rest of the page still exports, and the oversized image
/// is refused from its header, before any decode.
#[test]
fn an_image_that_cannot_fit_degrades_to_a_reported_placeholder() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const HUGE: u32 = 7;
    const SMALL: u32 = 8;
    let mut png_header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&[8, 6, 0, 0, 0]);
    state.register_asset(HUGE, png_header);
    state.register_asset_rgba(SMALL, [255, 0, 0, 255].repeat(4), 2, 2);
    state
        .pool
        .upsert(image_node(20, HUGE, 0.0, 0.0, 1000.0, 1000.0));
    state
        .pool
        .upsert(image_node(21, SMALL, 2000.0, 0.0, 1000.0, 1000.0));
    crate::metrics::reset_frame_metrics();
    let id = state
        .begin_region_export_with_format(preview_request(), RegionExportFormat::TransparentPng);
    let artifact = match drain(&mut state, id) {
        ExportOutcome::Completed(artifact) => artifact,
        outcome => panic!("export failed with {outcome:?}"),
    };
    assert_eq!(artifact.images_omitted, vec![20]);
    assert!(artifact
        .report()
        .has(crate::export::pdf::DegradationCode::ImageBudgetRejected));
    assert_eq!(pixel(&artifact.bytes, 250, 50), [255, 0, 0, 255]);
    assert_eq!(
        crate::metrics::frame_metrics().image_decodes,
        0,
        "header dimensions must refuse the asset before Image::from_encoded",
    );
}

/// A flat picture of `size` in one colour, encoded as `format`.
fn encoded_of(size: (i32, i32), format: skia_safe::EncodedImageFormat) -> Vec<u8> {
    let mut surface = skia_safe::surfaces::raster_n32_premul(size).expect("raster");
    surface
        .canvas()
        .clear(skia_safe::Color::from_rgb(200, 90, 40));
    let image = surface.image_snapshot();
    let bytes = image.encode(None, format, 90).expect("encode");
    bytes.as_bytes().to_vec()
}

/// What is left out of an export at two device pixels per unit of a page that
/// shows `photos` pictures of `source` at 400 × 300 units, four in a row.
fn left_out(photos: u32, source: &[u8]) -> Option<Vec<u32>> {
    let mut state = state()?;
    for index in 0..photos {
        state.register_asset(100 + index, source.to_vec());
        let (x, y) = ((index % 4) as f32 * 400.0, (index / 4) as f32 * 300.0);
        state
            .pool
            .upsert(image_node(10 + index, 100 + index, x, y, 400.0, 300.0));
    }
    let request = RegionExportRequest {
        scale: 1.0,
        width: 1600.0,
        height: 1200.0,
        dpr: 2.0,
        ..preview_request()
    };
    let id = state.begin_region_export_with_format(request, RegionExportFormat::TransparentPng);
    let artifact = match drain(&mut state, id) {
        ExportOutcome::Completed(artifact) => artifact,
        outcome => panic!("export failed with {outcome:?}"),
    };
    let [r, g, b, a] = pixel(&artifact.bytes, 400, 300);
    let near = |a: u8, b: u8| a.abs_diff(b) <= 3;
    if artifact.images_omitted.is_empty() {
        assert!(near(r, 200) && near(g, 90) && near(b, 40) && a == 255);
    }
    Some(artifact.images_omitted)
}

/// Every photo of a page is in its export, however many there are: what one
/// takes while it is brought to its size is free again before the next.
#[test]
fn a_page_of_photos_exports_all_of_them() {
    let photo = encoded_of((4000, 3000), skia_safe::EncodedImageFormat::JPEG);
    let Some(left_out) = left_out(16, &photo) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    assert_eq!(left_out, Vec::<u32>::new());
}

/// The photos a phone takes now and the screenshot of a long page.
#[test]
fn a_photo_of_48_megapixels_and_a_long_screenshot_are_in_the_export() {
    for (size, format) in [
        ((8064, 6048), skia_safe::EncodedImageFormat::JPEG),
        ((2880, 15_000), skia_safe::EncodedImageFormat::PNG),
    ] {
        let Some(left_out) = left_out(1, &encoded_of(size, format)) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        assert_eq!(left_out, Vec::<u32>::new(), "{size:?}");
    }
}

/// A PDF holds the photos and the screenshots of its page, one or many.
#[test]
fn a_pdf_holds_the_pictures_of_its_page() {
    use skia_safe::EncodedImageFormat::{JPEG, PNG};
    let photo = encoded_of((4000, 3000), JPEG);
    let screenshot = encoded_of((2880, 1800), PNG);
    for (photos, photo) in [(1, &photo), (6, &photo), (6, &screenshot)] {
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut frame = image_node(1, 0, 0.0, 0.0, 1200.0, 600.0);
        (frame.kind, frame.image) = (Kind::Frame, None);
        state.pool.upsert(frame);
        for index in 0..photos {
            state.register_asset(100 + index, photo.clone());
            let (x, y) = ((index % 3) as f32 * 400.0, (index / 3) as f32 * 300.0);
            let mut node = image_node(10 + index, 100 + index, x, y, 400.0, 300.0);
            node.parent = 1;
            state.pool.upsert(node);
        }
        let exported = state.export_node_pdf(1, true);
        let (bytes, report) = exported.unwrap_or_else(|error| panic!("{photos}: {error:?}"));
        assert!(report.degradations.is_empty(), "{photos}: {report:?}");
        println!("{photos} photos: a PDF of {} kB", bytes.len() / 1024);
    }
}

/// Pictures that hardly get smaller as a file, a large one and many, still leave
/// room for the document they go into.
#[test]
fn a_pdf_holds_pictures_as_large_as_the_whole_budget() {
    use skia_safe::EncodedImageFormat::{JPEG, PNG};
    let noise = |mut seed: u32, side: i32, format| {
        let pixels: Vec<u8> = std::iter::repeat_with(|| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed | 0xFF).to_be_bytes()
        })
        .take((side * side) as usize)
        .flatten()
        .collect();
        let info = ImageInfo::new((side, side), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let row_bytes = side as usize * 4;
        let image = skia_safe::images::raster_from_data(&info, Data::new_copy(&pixels), row_bytes);
        let encoded = image.expect("noise").encode(None, format, 100);
        encoded.expect("encode").as_bytes().to_vec()
    };
    let photo = noise(1, 2400, JPEG);
    let count = (100 << 20) / photo.len() as u32 + 1;
    let photos = std::iter::once(photo).chain((2..=count).map(|seed| noise(seed, 2400, JPEG)));
    for files in [vec![noise(1, 4350, PNG)], photos.collect()] {
        let count = files.len();
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut frame = image_node(1, 0, 0.0, 0.0, 1400.0, 1400.0);
        (frame.kind, frame.image) = (Kind::Frame, None);
        state.pool.upsert(frame);
        for (index, file) in (0..).zip(files) {
            state.register_asset(100 + index, file);
            let mut node = image_node(10 + index, 100 + index, 0.0, 0.0, 1400.0, 1400.0);
            node.parent = 1;
            state.pool.upsert(node);
        }
        let exported = state.export_node_pdf(1, true);
        let (_, report) = exported.unwrap_or_else(|error| panic!("{count}: {error:?}"));
        assert!(report.degradations.is_empty(), "{count}: {report:?}");
    }
}

/// A region export prepares only the images it can show: a photo far outside
/// the exported rect is never decoded, so a huge one there cannot cost the
/// preview anything.
#[test]
fn a_region_export_skips_images_outside_its_rect() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let mut png_header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR".to_vec();
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&10_000u32.to_be_bytes());
    png_header.extend_from_slice(&[8, 6, 0, 0, 0]);
    state.register_asset(7, png_header);
    state
        .pool
        .upsert(image_node(20, 7, 50_000.0, 50_000.0, 1000.0, 1000.0));
    let id = state
        .begin_region_export_with_format(preview_request(), RegionExportFormat::TransparentPng);
    match drain(&mut state, id) {
        ExportOutcome::Completed(artifact) => assert!(artifact.images_omitted.is_empty()),
        outcome => panic!("export failed with {outcome:?}"),
    }
}

/// Downsampling reads every source pixel: one-pixel black and white stripes
/// drawn at a sixteenth of their size export as their average, not as whichever
/// stripes a sparse sample happens to land on.
#[test]
fn a_downsampled_image_averages_its_source() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    const W: u32 = 1024;
    const H: u32 = 64;
    let stripes: Vec<u8> = (0..W * H)
        .flat_map(|index| {
            let v = if index % 2 == 0 { 0 } else { 255 };
            [v, v, v, 255]
        })
        .collect();
    state.register_asset_rgba(5, stripes, W, H);
    state
        .pool
        .upsert(image_node(40, 5, 0.0, 0.0, W as f32, H as f32));
    let id = state.begin_region_export_with_format(
        RegionExportRequest {
            scale: 1.0 / 16.0,
            width: 64.0,
            height: 4.0,
            ..preview_request()
        },
        RegionExportFormat::TransparentPng,
    );
    let artifact = match drain(&mut state, id) {
        ExportOutcome::Completed(artifact) => artifact,
        outcome => panic!("export failed with {outcome:?}"),
    };
    for x in [5, 20, 33, 58] {
        let [r, g, b, a] = pixel(&artifact.bytes, x, 2);
        assert_eq!(a, 255);
        for channel in [r, g, b] {
            assert!(
                (112..=144).contains(&channel),
                "x {x}: {channel} is not the stripes' average"
            );
        }
    }
}

/// Drawn at or above its native size an image keeps every source pixel: a 2 × 1
/// red|blue image scaled ×100 still shows both halves.
#[test]
fn an_image_drawn_above_native_keeps_its_native_pixels() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    state.register_asset_rgba(9, [[255, 0, 0, 255], [0, 0, 255, 255]].concat(), 2, 1);
    state.pool.upsert(image_node(30, 9, 0.0, 0.0, 2.0, 1.0));
    let id = state.begin_node_export(NodeExportRequest {
        node_id: 30,
        scale: 100.0,
        format: EXPORT_FORMAT_PNG,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    });
    let artifact = match drain(&mut state, id) {
        ExportOutcome::Completed(artifact) => artifact,
        outcome => panic!("export failed with {outcome:?}"),
    };
    assert_eq!(pixel(&artifact.bytes, 20, 50), [255, 0, 0, 255]);
    assert_eq!(pixel(&artifact.bytes, 180, 50), [0, 0, 255, 255]);
}
