//! A PDF shows a picture as the canvas does: every way a picture can fill a
//! shape is exported as a PDF and as a PNG, and the two are compared.

use std::sync::Arc;

use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use skia_safe::{image::CachingHint, AlphaType, Color, ColorType, Data, Image, ImageInfo, Rect};

use super::image_footprint_tests_metal::drain;
use super::*;
use crate::export::pdf::{tests::pdf_oracle, ExportReport};
use crate::render::RenderState;
use crate::scene::paint_data::{
    BlendMode, Effect, EffectKind, Fill, ImageFit, ImageRef, Paint as ScenePaint,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;
use crate::testing::turned_jpeg;

const PNG: u32 = 5;
const JPEG: u32 = 6;
const TURNED_JPEG: u32 = 7;
const CUT_JPEG: u32 = 8;
const PICTURE: (i32, i32) = (240, 160);

/// A picture whose four corners differ, so a wrong place, crop or turn shows.
fn picture((w, h): (i32, i32)) -> Image {
    let mut surface = skia_safe::surfaces::raster_n32_premul((w, h)).expect("raster");
    let canvas = surface.canvas();
    let (w, h) = (w as f32 / 3.0, h as f32 / 2.0);
    let colors = [0xCC2020, 0x20A040, 0x2040CC, 0xE0C020, 0x802080, 0xF0F0F0];
    for (index, rgb) in colors.into_iter().enumerate() {
        let (x, y) = ((index % 3) as f32 * w, (index / 3) as f32 * h);
        let mut paint = skia_safe::Paint::default();
        paint.set_color(Color::new(0xFF00_0000 | rgb));
        canvas.draw_rect(Rect::from_xywh(x, y, w, h), &paint);
    }
    surface.image_snapshot()
}

fn encoded(image: &Image, format: skia_safe::EncodedImageFormat) -> Vec<u8> {
    let bytes = image.encode(None, format, 100).expect("encode");
    bytes.as_bytes().to_vec()
}

fn state() -> Option<RenderState> {
    use skia_safe::EncodedImageFormat;
    let mut state = crate::testing::offscreen_state(8, 8)?;
    let image = picture(PICTURE);
    let jpeg = encoded(&image, EncodedImageFormat::JPEG);
    state.register_asset(PNG, encoded(&image, EncodedImageFormat::PNG));
    state.register_asset(TURNED_JPEG, turned_jpeg(&jpeg));
    state.register_asset(JPEG, jpeg);
    Some(state)
}

fn shape(id: u32, kind: Kind, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent: ROOT_PARENT,
        kind,
        w,
        h,
        ..Shape::default()
    }
}

fn image_fill(image: ImageRef, opacity: f32) -> Fill {
    Fill {
        visible: true,
        opacity,
        blend_mode: BlendMode::Normal,
        paint: ScenePaint::Image { image },
    }
}

/// `png` over white, `w × h` RGBA.
fn over_white(png: &[u8]) -> (usize, usize, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(png)).expect("decode PNG");
    let (w, h) = (image.width(), image.height());
    let mut surface = skia_safe::surfaces::raster_n32_premul((w, h)).expect("raster");
    surface.canvas().clear(Color::WHITE);
    surface.canvas().draw_image(&image, (0, 0), None);
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut rgba = vec![0; (w * h * 4) as usize];
    let flat = surface.image_snapshot();
    assert!(flat.read_pixels(&info, &mut rgba, w as usize * 4, (0, 0), CachingHint::Allow));
    (w as usize, h as usize, rgba)
}

/// Export node 1 both ways and answer the share of pixels that differ clearly.
/// Edges fall between pixels differently in the two renderers, so a few do.
fn differing(state: &mut RenderState) -> (f64, Vec<u8>, ExportReport) {
    let request = state.begin_node_export(NodeExportRequest {
        node_id: 1,
        scale: 2.0,
        format: EXPORT_FORMAT_PNG,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    });
    let ExportOutcome::Completed(png) = drain(state, request) else {
        panic!("PNG export");
    };
    let png = png.bytes;
    let (width, height, expected) = over_white(&png);
    let (pdf, report) = state.export_node_pdf(1, true).expect("PDF export");
    let parsed = Pdf::new(Arc::new(pdf.clone())).expect("parse PDF");
    let page = pdf_oracle::rasterize_page(&parsed.pages()[0], 2.0, WHITE);
    assert_eq!(
        (page.width() as usize, page.height() as usize),
        (width, height)
    );
    let far = page
        .data_as_u8_slice()
        .chunks_exact(4)
        .zip(expected.chunks_exact(4))
        .filter(|(a, b)| a.iter().zip(*b).any(|(a, b)| a.abs_diff(*b) > 24))
        .count();
    (far as f64 / (width * height) as f64, pdf, report)
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

fn assert_same(state: &mut RenderState, case: &str) -> Vec<u8> {
    let (share, pdf, report) = differing(state);
    assert!(report.degradations.is_empty(), "{case}: {report:?}");
    assert!(share < 0.02, "{case}: {:.1} % differ", share * 100.0);
    pdf
}

const FITS: [ImageFit; 5] = [
    ImageFit::Fill,
    ImageFit::Contain,
    ImageFit::Cover,
    ImageFit::Crop,
    ImageFit::Tile,
];

fn image_of(asset_id: u32, fit: ImageFit) -> ImageRef {
    ImageRef {
        asset_id,
        fit,
        crop: (fit == ImageFit::Crop).then_some([0.5, 0.0, 0.25, 0.0, 0.6, 0.1]),
        tile_scale: (fit == ImageFit::Tile).then_some(0.25),
        ..ImageRef::default()
    }
}

#[test]
fn a_picture_fills_a_shape_in_a_pdf_as_on_the_canvas() {
    for asset in [PNG, JPEG, TURNED_JPEG] {
        for fit in FITS {
            let Some(mut state) = state() else {
                eprintln!("[skip] no system-default Metal device");
                return;
            };
            let mut frame = shape(1, Kind::Rect, 130.0, 110.0);
            frame.corner_radius = [24.0; 4];
            frame.fills = vec![
                Fill {
                    paint: ScenePaint::Solid { rgba: 0x103050FF },
                    ..image_fill(ImageRef::default(), 1.0)
                },
                image_fill(image_of(asset, fit), 0.75),
            ];
            state.pool.upsert(frame);
            let pdf = assert_same(&mut state, &format!("fill, asset {asset}, {fit:?}"));
            // macOS draws a pattern inside a transparency group upside down, so
            // the page itself draws it.
            let parsed = Pdf::new(Arc::new(pdf)).expect("parse PDF");
            let patterns = parsed.pages()[0].resources().patterns.len();
            assert_eq!(
                patterns > 0,
                fit == ImageFit::Tile,
                "asset {asset}, {fit:?}"
            );
        }
    }
}

#[test]
fn an_image_node_keeps_its_fit_and_corners_in_a_pdf() {
    for asset in [PNG, JPEG, TURNED_JPEG] {
        for fit in FITS {
            let Some(mut state) = state() else {
                eprintln!("[skip] no system-default Metal device");
                return;
            };
            let mut node = shape(1, Kind::Image, 130.0, 110.0);
            node.corner_radius = [24.0; 4];
            node.image = Some(image_of(asset, fit));
            state.pool.upsert(node);
            assert_same(&mut state, &format!("image, asset {asset}, {fit:?}"));
        }
    }
}

#[test]
fn a_toned_photo_keeps_its_tones_in_a_pdf() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let mut node = shape(1, Kind::Rect, 120.0, 80.0);
    let mut image = image_of(JPEG, ImageFit::Fill);
    image.adjust = Some([0.2, 0.3, -0.8, 0.4, 0.0, 0.0, 0.2]);
    node.fills = vec![image_fill(image, 1.0)];
    state.pool.upsert(node);
    assert_same(&mut state, "toned");
}

/// Readers disagree on a file that ends early, so what the canvas decodes of it
/// goes into the document.
#[test]
fn a_photo_that_is_not_whole_looks_in_a_pdf_as_on_the_canvas() {
    for as_fill in [false, true] {
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut jpeg = encoded(&picture(PICTURE), skia_safe::EncodedImageFormat::JPEG);
        jpeg.truncate(jpeg.len() * 2 / 3);
        state.register_asset(CUT_JPEG, jpeg);
        let image = image_of(CUT_JPEG, ImageFit::Fill);
        let mut node = shape(1, Kind::Image, 130.0, 110.0);
        if as_fill {
            node.kind = Kind::Rect;
            node.fills = vec![image_fill(image, 1.0)];
        } else {
            node.image = Some(image);
        }
        state.pool.upsert(node);
        assert_same(&mut state, &format!("cut, as a fill: {as_fill}"));
    }
}

/// A JPEG is not decoded and pressed again: the document holds the file.
#[test]
fn a_photo_goes_into_a_pdf_as_the_file_it_is() {
    let Some(mut state) = state() else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let file = encoded(&picture(PICTURE), skia_safe::EncodedImageFormat::JPEG);
    // Behind the segment that only names the format.
    let jpeg = &file[2 + 18..];
    assert_eq!(&file[6..11], b"JFIF\0");
    let mut frame = shape(1, Kind::Frame, 240.0, 80.0);
    frame.fills = vec![image_fill(image_of(JPEG, ImageFit::Cover), 1.0)];
    let mut child = shape(2, Kind::Image, 60.0, 40.0);
    child.parent = 1;
    child.image = Some(image_of(JPEG, ImageFit::Crop));
    state.pool.upsert(frame);
    state.pool.upsert(child);
    crate::metrics::reset_frame_metrics();
    let (pdf, report) = state.export_node_pdf(1, true).expect("PDF export");
    assert!(report.degradations.is_empty(), "{report:?}");
    assert_eq!(crate::metrics::frame_metrics().image_decodes, 0);
    assert!(contains(&pdf, jpeg), "the file is in the document");
    assert!(pdf.len() < jpeg.len() + 8192, "and it is there once");

    // What the camera wrote about a photo stays out of the document.
    let mut node = shape(1, Kind::Image, 40.0, 60.0);
    node.image = Some(image_of(TURNED_JPEG, ImageFit::Fill));
    state.pool.upsert(node);
    let (pdf, _) = state.export_node_pdf(1, true).expect("PDF export");
    assert!(contains(&pdf, jpeg) && !contains(&pdf, b"Exif"));
}

/// A shadow makes a raster island of its node, the photo in it included; a node
/// too large for one loses the shadow, and keeps the photo.
#[test]
fn a_photo_with_a_shadow_is_in_the_pdf_whatever_its_size() {
    for width in [120.0, 3000.0] {
        let Some(mut state) = state() else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        let mut card = shape(1, Kind::Rect, width, 80.0);
        card.fills = vec![image_fill(image_of(PNG, ImageFit::Fill), 1.0)];
        card.effects = vec![Effect {
            kind: EffectKind::DropShadow,
            visible: true,
            blend_mode: BlendMode::Normal,
            rgba: 0x00000080,
            offset: (0.0, 4.0),
            radius: 8.0,
            spread: 0.0,
            program: None,
        }];
        state.pool.upsert(card);
        let (pdf, _) = state.export_node_pdf(1, true).expect("PDF export");
        let parsed = Pdf::new(Arc::new(pdf)).expect("parse PDF");
        let page = pdf_oracle::rasterize_page(&parsed.pages()[0], 1.0, WHITE);
        let at = (20 * page.width() as usize + 20) * 4;
        let [r, g, b] = [0, 1, 2].map(|channel| page.data_as_u8_slice()[at + channel]);
        assert!(
            r > 180 && g < 60 && b < 60,
            "width {width}: the photo's first corner is red, not {r} {g} {b}"
        );
    }
}
