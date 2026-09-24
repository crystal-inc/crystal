//! Non-E2E visual oracle for transformed Auto Layout output.
//!
//! TypeScript resolves the current-Flex reservation and writes the committed
//! bulk fixture. This test independently decodes that wire payload in Rust and
//! sends it through render-core's production CPU paint walk. Pixel samples pin
//! the corrected 45° silhouette against all four sides of its hug container.

use std::fs;
use std::path::PathBuf;

use render_core::render::instances::EmptyInstanceProvider;
use render_core::render::paint::paint_export_roots;
use render_core::render::{EmptyImageProvider, EmptyTextLayoutProvider};
use render_core::scene::modifiers::Modifiers;
use render_core::scene::{apply_delta_v2, ShapesPool};
use render_core::text::fonts::FontStore;
use skia_safe::image::CachingHint;
use skia_safe::{surfaces, AlphaType, Color, ColorType, ImageInfo, Matrix};

const SIZE: i32 = 150;

fn fixture() -> Vec<u8> {
    fs::read(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/v2-autolayout-transformed.bin"),
    )
    .expect("read TS-authored transformed Auto Layout fixture")
}

#[test]
fn transformed_auto_layout_bulk_raster_touches_each_reserved_edge_once() {
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &fixture()).expect("fixture delta applies");
    assert_eq!(applied.upserted.len(), 2);

    let frame = pool.get(applied.upserted[0]).expect("hug frame");
    let child = pool.get(applied.upserted[1]).expect("rotated child");
    assert_eq!((frame.x, frame.y), (10.0, 10.0));
    assert!((frame.w - 127.279_22).abs() < 1e-5);
    assert!((frame.h - 127.279_22).abs() < 1e-5);
    assert!((child.x - 13.639_61).abs() < 1e-5);
    assert!((child.y - 23.639_61).abs() < 1e-5);
    assert_eq!((child.w, child.h, child.rotation), (100.0, 80.0, 45.0));

    let mut surface = surfaces::raster_n32_premul((SIZE, SIZE)).expect("raster surface");
    paint_export_roots(
        surface.canvas(),
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &FontStore::new(),
        &EmptyTextLayoutProvider,
        pool.roots(),
        &Matrix::new_identity(),
        1.0,
        Color::TRANSPARENT,
    );

    let image = surface.image_snapshot();
    let info = ImageInfo::new((SIZE, SIZE), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut pixels = vec![0u8; SIZE as usize * SIZE as usize * 4];
    assert!(image.read_pixels(
        &info,
        &mut pixels,
        SIZE as usize * 4,
        (0, 0),
        CachingHint::Allow,
    ));
    let pixel = |x: usize, y: usize| {
        let offset = (y * SIZE as usize + x) * 4;
        &pixels[offset..offset + 4]
    };

    assert_eq!(pixel(74, 74), &[255, 0, 0, 255], "opaque red centre");
    for (name, x, y) in [
        ("top", 67, 12),
        ("right", 135, 81),
        ("bottom", 81, 135),
        ("left", 12, 67),
    ] {
        assert!(
            pixel(x, y)[3] > 200,
            "{name} reservation edge must contain the rotated child"
        );
    }
    for (name, x, y) in [
        ("top-left", 12, 12),
        ("top-right", 135, 12),
        ("bottom-right", 135, 135),
        ("bottom-left", 12, 135),
    ] {
        assert_eq!(
            pixel(x, y)[3],
            0,
            "{name} AABB corner must stay outside the rotated silhouette"
        );
    }
}
