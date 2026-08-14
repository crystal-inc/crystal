//! Observable Slice-export oracle for occurrence-specific text geometry.
//!
//! Two instances share one source text node and identical characters. Their
//! normalized descendant overrides change only the effective text box, so a
//! cache keyed only by source/text content incorrectly reuses one layout.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::sync::Arc;

use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::hayro_interpret::InterpreterSettings;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::{render, RenderCache, RenderSettings};
use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
    KIND_FRAME, KIND_INSTANCE, KIND_SLICE, KIND_TEXT, LIST_STYLE_NONE, OFFSET_BLENDMODE,
    OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT,
    OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_UPSERT,
    SECTION_BIT_INSTANCE_OVERRIDES, SECTION_BIT_TEXT, TEXT_ALIGN_LEFT, TEXT_TRUNCATION_NONE,
    UPSERT_CORE_SIZE, VERTICAL_ALIGN_TOP,
};
use render_core::render::{
    ExportOutcome, ExportStatus, InstantClock, NodeExportRequest, RenderState, Viewport,
};
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

const PNG: u32 = 0;
const JPEG: u32 = 1;
const SLICE_ID: u32 = 90;
const ORDINARY_TEXT_ID: u32 = 91;
const W: i32 = 210;
const H: i32 = 180;

#[allow(clippy::too_many_arguments)]
fn core(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    visible: bool,
    sections: u16,
    instance_variant: u32,
) -> Vec<u8> {
    let mut out = vec![0; UPSERT_CORE_SIZE];
    out[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    out[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    out[OFFSET_KIND] = kind;
    out[OFFSET_FLAGS] = if visible { CORE_FLAG_VISIBLE } else { 0 };
    out[OFFSET_BLENDMODE] = BLEND_NORMAL;
    out[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    out[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    out[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    out[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    out[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    out[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&sections.to_le_bytes());
    out[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&instance_variant.to_le_bytes());
    out
}

fn header(count: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&DELTA_MAGIC_BYTES);
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    out
}

fn push(out: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    out.push(OP_UPSERT);
    out.extend_from_slice(&[0; 3]);
    out.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    out.extend_from_slice(core);
    out.extend_from_slice(sections);
}

fn text_section(text: &str) -> Vec<u8> {
    let blob = text.as_bytes();
    let mut out = vec![
        AUTO_RESIZE_FIXED,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&[0; 2]);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.push(TEXT_ALIGN_LEFT);
    out.push(LIST_STYLE_NONE);
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&[0; 2]);
    let mut span = vec![0; 52];
    span[0..4].copy_from_slice(&1u32.to_le_bytes());
    span[8..12].copy_from_slice(&(blob.len() as u32).to_le_bytes());
    span[12..16].copy_from_slice(&18f32.to_le_bytes());
    span[16..20].copy_from_slice(&400i32.to_le_bytes());
    span[20..24].copy_from_slice(&0x000000FFu32.to_le_bytes());
    out.extend_from_slice(&span);
    out.extend_from_slice(blob);
    out
}

fn size_override(hash: u64, source_id: u32, width: f32, height: f32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&((hash >> 32) as u32).to_le_bytes());
    out.extend_from_slice(&(hash as u32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&source_id.to_le_bytes());
    out.extend_from_slice(
        &(INSTANCE_OVERRIDE_CORE_FLAG_WIDTH | INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT).to_le_bytes(),
    );
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&1f32.to_le_bytes());
    out.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&[0; 16]);
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out
}

fn scene() -> Vec<u8> {
    let mut out = header(7);
    push(
        &mut out,
        &core(100, 0, KIND_FRAME, 500.0, 500.0, 100.0, 180.0, false, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(10, 100, KIND_FRAME, 0.0, 0.0, 100.0, 180.0, true, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_TEXT,
            4.0,
            4.0,
            92.0,
            172.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("SAME SAME SAME SAME"),
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            100.0,
            180.0,
            true,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &size_override(0x1111, 11, 92.0, 172.0),
    );
    push(
        &mut out,
        &core(
            21,
            0,
            KIND_INSTANCE,
            110.0,
            0.0,
            100.0,
            180.0,
            true,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &size_override(0x2222, 11, 32.0, 172.0),
    );
    push(
        &mut out,
        &core(
            SLICE_ID, 0, KIND_SLICE, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    push(
        &mut out,
        &core(
            ORDINARY_TEXT_ID,
            0,
            KIND_TEXT,
            300.0,
            0.0,
            92.0,
            172.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("SAME SAME SAME SAME"),
    );
    out
}

fn state() -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(256, 192)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 256.0,
            surface_h: 192.0,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&scene()), 0, "fixture delta must apply");
    Some(state)
}

fn export_raster(state: &mut RenderState, node_id: u32, format: u32) -> Vec<u8> {
    let request_id = state.begin_node_export(NodeExportRequest {
        node_id,
        scale: 1.0,
        format,
        quality: 100,
        contents_only: true,
    });
    let clock = InstantClock::default();
    for _ in 0..1000 {
        match state.export_status(request_id) {
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            ExportStatus::Completed => {
                return match state.take_export_outcome(request_id).expect("outcome") {
                    ExportOutcome::Completed(bytes) => bytes,
                    other => panic!("expected completed export, got {other:?}"),
                };
            }
            status => panic!("unexpected export status {status:?}"),
        }
    }
    panic!("export did not terminalize")
}

fn rgba(bytes: &[u8]) -> (i32, i32, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode rendered output");
    let (w, h) = (image.width(), image.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut pixels = vec![0; w as usize * h as usize * 4];
    assert!(image.read_pixels(
        &info,
        &mut pixels,
        w as usize * 4,
        (0, 0),
        CachingHint::Allow
    ));
    (w, h, pixels)
}

fn rendered_pdf(bytes: Vec<u8>) -> (i32, i32, Vec<u8>) {
    let pdf = Pdf::new(Arc::new(bytes)).expect("parse public PDF output");
    assert_eq!(pdf.pages().len(), 1);
    let pixmap = render(
        &pdf.pages()[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 1.0,
            y_scale: 1.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    rgba(
        &pixmap
            .into_png()
            .expect("encode independently rendered PDF"),
    )
}

fn last_ink_row(pixels: &(i32, i32, Vec<u8>), start_x: usize, end_x: usize) -> Option<usize> {
    let (w, h, bytes) = pixels;
    (0..*h as usize).rev().find(|&y| {
        (start_x..end_x).any(|x| {
            let i = (y * *w as usize + x) * 4;
            bytes[i + 3] > 32 && bytes[i] < 140 && bytes[i + 1] < 140 && bytes[i + 2] < 140
        })
    })
}

fn assert_distinct_occurrence_layouts(label: &str, pixels: &(i32, i32, Vec<u8>)) {
    assert_eq!((pixels.0, pixels.1), (W, H), "{label}: exact Slice bounds");
    let wide_last = last_ink_row(pixels, 0, 100).expect("wide occurrence ink");
    let narrow_last = last_ink_row(pixels, 110, 210).expect("narrow occurrence ink");
    assert!(
        narrow_last >= wide_last + 30,
        "{label}: identical text must reflow for each normalized text box; wide last row={wide_last}, narrow last row={narrow_last}"
    );
}

fn assert_slice_raster(format: u32, label: &str) {
    let Some(mut state) = state() else {
        eprintln!("no Metal device; skipping occurrence oracle");
        return;
    };
    let pixels = rgba(&export_raster(&mut state, SLICE_ID, format));
    assert_distinct_occurrence_layouts(label, &pixels);
}

#[test]
fn slice_png_renders_identical_text_per_occurrence_geometry() {
    assert_slice_raster(PNG, "PNG");
}

#[test]
fn slice_jpg_renders_identical_text_per_occurrence_geometry() {
    assert_slice_raster(JPEG, "JPG");
}

#[test]
fn slice_pdf_renders_identical_text_per_occurrence_geometry() {
    let Some(mut state) = state() else { return };
    let (bytes, _) = state
        .export_node_pdf(SLICE_ID, true)
        .expect("Slice PDF export");
    assert_distinct_occurrence_layouts("PDF", &rendered_pdf(bytes));
}

#[test]
fn ordinary_non_slice_text_export_keeps_existing_layout() {
    for format in [PNG, JPEG] {
        let Some(mut state) = state() else { return };
        let pixels = rgba(&export_raster(&mut state, ORDINARY_TEXT_ID, format));
        assert_eq!((pixels.0, pixels.1), (92, 172));
        assert!(last_ink_row(&pixels, 0, 92).is_some());
    }
    let Some(mut state) = state() else { return };
    let (bytes, _) = state
        .export_node_pdf(ORDINARY_TEXT_ID, true)
        .expect("ordinary PDF export");
    let pixels = rendered_pdf(bytes);
    assert_eq!((pixels.0, pixels.1), (92, 172));
    assert!(last_ink_row(&pixels, 0, 92).is_some());
}
