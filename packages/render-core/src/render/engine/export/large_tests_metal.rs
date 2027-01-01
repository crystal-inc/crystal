//! Exports larger than one graphics surface: they are painted in parts, and the
//! picture shows neither where a part ends nor that there were any.

use super::image_footprint_tests_metal::drain;
use super::parts::tests::with_surface_px;
use super::*;

use crate::render::RenderState;
use crate::scene::paint_data::{
    BlendMode, Effect, EffectKind, Fill, GradientStop, ImageFit, ImageRef, Paint,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;
use skia_safe::{AlphaType, ColorType, Data, Image, ImageInfo};

fn shape(id: u32, parent: u32, kind: Kind, (x, y, w, h): (f32, f32, f32, f32)) -> Shape {
    Shape {
        id,
        parent,
        kind,
        x,
        y,
        w,
        h,
        ..Shape::default()
    }
}

fn painted(mut shape: Shape, paint: Paint) -> Shape {
    shape.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint,
    }];
    shape
}

fn solid(id: u32, parent: u32, at: (f32, f32, f32, f32), rgba: u32) -> Shape {
    painted(shape(id, parent, Kind::Rect, at), Paint::Solid { rgba })
}

fn with_effect(mut shape: Shape, kind: EffectKind, radius: f32) -> Shape {
    shape.effects.push(Effect {
        kind,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0000_00b0,
        offset: (12.0, 30.0),
        radius,
        spread: 4.0,
        program: None,
    });
    shape
}

fn png((width, height): (i32, i32), colour: impl Fn(i32, i32) -> [u8; 4]) -> Vec<u8> {
    let pixels: Vec<u8> = (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .flat_map(|(x, y)| colour(x, y))
        .collect();
    let info = ImageInfo::new(
        (width, height),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    skia_safe::images::raster_from_data(&info, Data::new_copy(&pixels), width as usize * 4)
        .and_then(|image| image.encode(None, skia_safe::EncodedImageFormat::PNG, None))
        .expect("png")
        .as_bytes()
        .to_vec()
}

fn node(node_id: u32, scale: f32, format: u32) -> NodeExportRequest {
    NodeExportRequest {
        node_id,
        scale,
        format,
        quality: 90,
        contents_only: false,
        time_s: 0.0,
    }
}

fn artifact(state: &mut RenderState, id: ExportRequestId) -> RasterExportArtifact {
    match drain(state, id) {
        ExportOutcome::Completed(artifact) => artifact,
        outcome => panic!("the export ended with {outcome:?}"),
    }
}

/// A page with one layer that reads or paints beyond its own box.
fn page_with(kind: i32, state: &mut RenderState) {
    let mut page = painted(
        shape(1, ROOT_PARENT, Kind::Frame, (0.0, 0.0, 1400.0, 1400.0)),
        Paint::Linear {
            stops: vec![
                GradientStop {
                    position: 0.0,
                    rgba: 0xffe0_c0ff,
                },
                GradientStop {
                    position: 1.0,
                    rgba: 0x3050_90ff,
                },
            ],
            angle: 33.0,
            transform: None,
        },
    );
    page.clip_content = true;
    state.pool.upsert(page);
    // The parts meet between 700 and 1024 in both directions, whatever the margin.
    let at = (650.3, 600.6, 430.0, 560.0);
    let stripes = |state: &mut RenderState, parent, (x, y): (f32, f32)| {
        for stripe in 0..9 {
            let rgba = if stripe % 2 == 0 {
                0xe030_30ff
            } else {
                0x1020_40ff
            };
            let at = (x, y + stripe as f32 * 62.0, 430.0, 40.0);
            state.pool.upsert(solid(10 + stripe, parent, at, rgba));
        }
    };
    let layer = match kind {
        0 => with_effect(solid(2, 1, at, 0xffff_ffff), EffectKind::DropShadow, 60.0),
        1 => with_effect(solid(2, 1, at, 0x40c0_80ff), EffectKind::InnerShadow, 40.0),
        2 => with_effect(shape(2, 1, Kind::Frame, at), EffectKind::Blur, 30.0),
        3 => {
            stripes(state, 1, (at.0, at.1));
            let glass = solid(20, 1, at, 0xffff_ff40);
            with_effect(glass, EffectKind::BackgroundBlur, 50.0)
        }
        4 => {
            state.register_asset(
                7,
                png((640, 480), |x, y| {
                    [(x / 3) as u8, (y / 2) as u8, ((x ^ y) & 255) as u8, 255]
                }),
            );
            Shape {
                image: Some(ImageRef {
                    asset_id: 7,
                    fit: ImageFit::Cover,
                    ..ImageRef::default()
                }),
                rotation: 7.0,
                opacity: 0.8,
                ..shape(2, 1, Kind::Image, at)
            }
        }
        _ => {
            let circle = painted(
                shape(2, 1, Kind::Ellipse, at),
                Paint::Solid { rgba: 0xff90_00ff },
            );
            Shape {
                rotation: 21.0,
                blend_mode: BlendMode::Multiply,
                ..with_effect(circle, EffectKind::DropShadow, 220.0)
            }
        }
    };
    let id = layer.id;
    state.pool.upsert(layer);
    if kind == 2 {
        stripes(state, id, (0.0, 0.0));
    }
}

/// A shadow, a blur, a photo or a soft edge shows no border between two parts.
#[test]
fn a_picture_painted_in_parts_is_the_one_painted_in_one_piece() {
    for kind in 0..6 {
        let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
            eprintln!("[skip] no system-default Metal device");
            return;
        };
        page_with(kind, &mut state);
        let mut pixels = |surface| {
            with_surface_px(surface, || {
                let id = state.begin_node_export(node(1, 1.0, EXPORT_FORMAT_RGBA));
                let artifact = artifact(&mut state, id);
                assert!(artifact.images_omitted.is_empty());
                (artifact.node_geometry.expect("a size"), artifact.bytes)
            })
        };
        let ((size, whole), (size_in_parts, parts)) = (pixels(4096), pixels(1024));
        assert_eq!(size, size_in_parts);
        assert_eq!(whole.len(), parts.len());
        let width = size[2] as usize;
        let off = |index: usize| whole[index].abs_diff(parts[index]);
        let most = (0..whole.len()).max_by_key(|&index| off(index)).unwrap();
        let clear = (0..whole.len()).filter(|&index| off(index) > 4).count();
        // The edge of a turned photo is up to a sixth of a pixel off in either picture.
        let (allowed, few) = if kind == 4 {
            (48, whole.len() / 1000)
        } else {
            (4, 0)
        };
        assert!(
            off(most) <= allowed && clear <= few,
            "layer {kind}: {clear} values differ, at most {} at {:?}",
            off(most),
            (most / 4 % width, most / 4 / width)
        );
    }
}

/// A clip that starts at a fraction of a pixel, more than 2,048 pixels into a full
/// surface, around a blended layer: the last column of that surface is not painted.
#[test]
fn a_wide_picture_has_no_line_where_two_parts_meet() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let page = Shape {
        kind: Kind::Frame,
        ..solid(1, ROOT_PARENT, (0.0, 0.0, 9000.0, 60.0), 0xffff_ffff)
    };
    let frame = Shape {
        kind: Kind::Frame,
        clip_content: true,
        ..solid(2, 1, (2638.567, 10.4, 20_000.0, 40.0), 0x4080_c0ff)
    };
    let blended = Shape {
        blend_mode: BlendMode::Multiply,
        ..solid(3, 2, (0.0, 0.0, 105.0, 40.0), 0x8080_8080)
    };
    for shape in [page, frame, blended] {
        state.pool.upsert(shape);
    }
    let id = state.begin_node_export(NodeExportRequest {
        contents_only: true,
        ..node(1, 1.0, EXPORT_FORMAT_RGBA)
    });
    let picture = artifact(&mut state, id).bytes;
    assert_eq!(picture.len(), 9000 * 60 * 4);
    let row = &picture[30 * 9000 * 4..31 * 9000 * 4];
    let other = (2750..9000).find(|x| {
        let pixel = &row[x * 4..x * 4 + 4];
        let frame = [0x40, 0x80, 0xc0, 0xff];
        pixel.iter().zip(frame).any(|(a, b)| a.abs_diff(b) > 2)
    });
    assert_eq!(other, None, "the frame has another colour there");
}

#[test]
fn every_row_of_a_long_page_is_in_its_place() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let (width, height) = (200usize, 9000usize);
    let page = (0.0, 0.0, width as f32, height as f32);
    state.pool.upsert(painted(
        shape(1, ROOT_PARENT, Kind::Frame, page),
        Paint::Solid { rgba: 0xffff_ffff },
    ));
    for line in 0..height as u32 / 97 {
        let at = (0.0, line as f32 * 97.0, width as f32, 1.0);
        state.pool.upsert(solid(2 + line, 1, at, 0x0000_00ff));
    }
    let id = state.begin_node_export(node(1, 1.0, EXPORT_FORMAT_RGBA));
    let artifact = artifact(&mut state, id);
    for (y, row) in artifact.bytes.chunks_exact(width * 4).enumerate() {
        let line = y % 97 == 0 && y / 97 < height / 97;
        assert_eq!(row[0] == 0, line, "row {y}");
        assert!(row.chunks_exact(4).all(|px| px[..] == row[..4]), "row {y}");
    }
}

/// A screen of 1440 × 2200 at twice its size was refused.
#[test]
fn a_screen_at_double_size_is_a_file_in_both_formats() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    state.pool.upsert(solid(
        1,
        ROOT_PARENT,
        (0.0, 0.0, 1440.0, 2200.0),
        0x2080_e0ff,
    ));
    for format in [EXPORT_FORMAT_PNG, EXPORT_FORMAT_JPEG] {
        let id = state.begin_node_export(node(1, 2.0, format));
        let artifact = artifact(&mut state, id);
        let image = Image::from_encoded(Data::new_copy(&artifact.bytes)).expect("a picture");
        assert_eq!((image.width(), image.height()), (2880, 4400));
        assert_eq!(artifact.node_geometry, Some([0, 0, 2880, 4400]));
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        for at in [(3, 3), (2879, 2047), (1440, 2048), (0, 4399)] {
            let mut px = [0u8; 4];
            assert!(image.read_pixels(&info, &mut px, 4, at, skia_safe::image::CachingHint::Allow));
            let off = px
                .iter()
                .zip([0x20, 0x80, 0xe0, 0xff])
                .map(|(a, b)| a.abs_diff(b));
            assert!(off.max() <= Some(2), "format {format} at {at:?}: {px:?}");
        }
    }
}

#[test]
fn a_selection_and_a_slice_may_be_larger_than_one_surface() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    state.pool.upsert(solid(
        1,
        ROOT_PARENT,
        (100.0, 50.0, 300.0, 200.0),
        0xff00_00ff,
    ));
    state.pool.upsert(solid(
        2,
        ROOT_PARENT,
        (100.0, 4800.0, 300.0, 250.0),
        0x00ff_00ff,
    ));
    state.pool.upsert(shape(
        3,
        ROOT_PARENT,
        Kind::Slice,
        (0.0, 0.0, 400.0, 5000.0),
    ));
    let pixel = |bytes: &[u8], width: usize, x: usize, y: usize| -> [u8; 4] {
        let at = (y * width + x) * 4;
        bytes[at..at + 4].try_into().expect("a pixel")
    };
    for contents_only in [false, true] {
        let id = state.begin_selection_export(SelectionExportRequest {
            node_ids: vec![1, 2],
            scale: 1.0,
            format: EXPORT_FORMAT_RGBA,
            quality: 100,
            contents_only,
            preview_window: None,
        });
        let artifact = artifact(&mut state, id);
        assert_eq!(artifact.node_geometry, Some([100, 50, 300, 5000]));
        assert_eq!(pixel(&artifact.bytes, 300, 10, 10), [255, 0, 0, 255]);
        assert_eq!(pixel(&artifact.bytes, 300, 10, 2500), [0; 4]);
        assert_eq!(pixel(&artifact.bytes, 300, 299, 4999), [0, 255, 0, 255]);
    }
    let id = state.begin_node_export(node(3, 1.0, EXPORT_FORMAT_RGBA));
    let slice = artifact(&mut state, id);
    assert_eq!(slice.bytes.len(), 400 * 5000 * 4);
    assert_eq!(pixel(&slice.bytes, 400, 99, 60), [0; 4]);
    assert_eq!(pixel(&slice.bytes, 400, 100, 60), [255, 0, 0, 255]);
    assert_eq!(pixel(&slice.bytes, 400, 100, 4999), [0, 255, 0, 255]);
}

/// Six rows of twelve photos, one on another, each 4 MB at the size it is drawn:
/// 288 MB in all. Only those of the band being painted are held.
#[test]
fn a_long_page_of_photos_leaves_none_of_them_out() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    state.pool.upsert(shape(
        1,
        ROOT_PARENT,
        Kind::Frame,
        (0.0, 0.0, 1000.0, 6000.0),
    ));
    let mut id = 100;
    for (row, layer) in (0..6).flat_map(|row| (0..12).map(move |layer| (row, layer))) {
        id += 1;
        state.register_asset(
            id,
            png((1000, 1000), |_, _| [row * 40, layer * 20, 90, 255]),
        );
        let y = f32::from(row) * 1000.0;
        let mut photo = shape(id, 1, Kind::Image, (0.0, y, 1000.0, 1000.0));
        photo.image = Some(ImageRef {
            asset_id: id,
            fit: ImageFit::Fill,
            ..ImageRef::default()
        });
        state.pool.upsert(photo);
    }
    let request = state.begin_node_export(node(1, 1.0, EXPORT_FORMAT_RGBA));
    let artifact = artifact(&mut state, request);
    assert!(artifact.images_omitted.is_empty());
    for row in 0..6u8 {
        for y in [2, 500, 997] {
            let at = ((usize::from(row) * 1000 + y) * 1000 + 500) * 4;
            assert_eq!(artifact.bytes[at..at + 4], [row * 40, 220, 90, 255]);
        }
    }
}

/// 1,500 texts on a page that needs one surface.
#[test]
fn a_page_of_many_texts_is_a_file() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    state.pool.upsert(shape(
        1,
        ROOT_PARENT,
        Kind::Frame,
        (0.0, 0.0, 800.0, 3920.0),
    ));
    for index in 0..1500u32 {
        let (column, row) = ((index % 5) as f32, (index / 5) as f32);
        state.pool.upsert(Shape {
            id: 10 + index,
            parent: 1,
            ..super::tests_metal::text_shape(column * 160.0, row * 13.0, 150.0, 20.0)
        });
    }
    // 32 MiB admit about five hundred of them.
    let small = state
        .begin_node_export_with_text_budget(node(1, 1.0, EXPORT_FORMAT_RGBA), 32 * 1024 * 1024);
    assert!(!matches!(
        drain(&mut state, small),
        ExportOutcome::Completed(_)
    ));
    let request = state.begin_node_export(node(1, 1.0, EXPORT_FORMAT_RGBA));
    let artifact = artifact(&mut state, request);
    // The last text is there.
    let last = &artifact.bytes[(3887 * 800 * 4)..];
    assert!(last.chunks_exact(4).any(|px| px[3] > 200));
}

#[test]
fn only_a_format_or_the_file_itself_refuses_a_size() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    for (id, w, h) in [(1, 10.0, 66_000.0), (2, 1e6, 1e6), (3, 9000.0, 9000.0)] {
        state
            .pool
            .upsert(solid(id, ROOT_PARENT, (0.0, 0.0, w, h), 0x2080_e0ff));
    }
    let mut outcome = |id, format| {
        let request = state.begin_node_export(node(id, 1.0, format));
        drain(&mut state, request)
    };
    assert_eq!(outcome(1, EXPORT_FORMAT_JPEG), ExportOutcome::Rejected);
    assert!(matches!(
        outcome(1, EXPORT_FORMAT_PNG),
        ExportOutcome::Completed(_)
    ));
    assert_eq!(outcome(2, EXPORT_FORMAT_PNG), ExportOutcome::Rejected);
    // 324 MB of raw pixels.
    let oversized = outcome(3, EXPORT_FORMAT_RGBA);
    assert_eq!(RasterExportStatus::for_outcome(&oversized).code(), 10);
}

#[test]
fn an_omitted_effect_counts_once_per_instance_across_parts() {
    let Some(mut state) = crate::testing::offscreen_state(8, 8) else {
        eprintln!("[skip] no system-default Metal device");
        return;
    };
    let frame = (0.0, 0.0, 100.0, 100.0);
    state.pool.upsert(shape(1, ROOT_PARENT, Kind::Frame, frame));
    state
        .pool
        .upsert(shape(10, ROOT_PARENT, Kind::Frame, frame));
    let mut child = with_effect(solid(11, 10, frame, 0xff00_00ff), EffectKind::Program, 0.0);
    child.effects[0].program = Some(crate::scene::paint_data::ProgramUse {
        wire_id: 99,
        knobs: Box::new([]),
        bleed: 0.0,
    });
    state.pool.upsert(child);
    for id in [2, 3] {
        state.pool.upsert(Shape {
            instance_variant: Some(10),
            ..shape(id, 1, Kind::Instance, frame)
        });
    }
    for side in [4096, 64] {
        let losses = with_surface_px(side, || {
            let id = state.begin_node_export(node(1, 1.0, EXPORT_FORMAT_PNG));
            artifact(&mut state, id).effects_omitted
        });
        assert_eq!(losses, [11, 11]);
    }
}
