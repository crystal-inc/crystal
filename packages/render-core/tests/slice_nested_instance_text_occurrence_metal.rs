//! Observable Slice-export oracle for nested component-text occurrences.
//!
//! One outer instance owns two normalized records. Each record supplies a
//! distinct exposed text value to a different nested instance, while both
//! nested instances project the same source text node with identical geometry.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::sync::Arc;

use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::hayro_interpret::InterpreterSettings;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::{render, RenderCache, RenderSettings};
use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, KIND_FRAME, KIND_INSTANCE, KIND_SLICE, KIND_TEXT, LIST_STYLE_NONE,
    OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_UPSERT,
    SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_INSTANCE_OVERRIDES, SECTION_BIT_TEXT, TEXT_ALIGN_LEFT,
    TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE, VERTICAL_ALIGN_TOP,
};
use render_core::render::{
    ExportOutcome, ExportStatus, InstantClock, NodeExportRequest, RenderState, Viewport,
};
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

const PNG: u32 = 0;
const JPEG: u32 = 1;
const TEXT_DEF: u32 = 77;
const SOURCE_TEXT: u32 = 31;
const SLICE_ID: u32 = 90;
const ORDINARY_TEXT_ID: u32 = 91;
const W: i32 = 210;
const H: i32 = 60;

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
    span[12..16].copy_from_slice(&24f32.to_le_bytes());
    span[16..20].copy_from_slice(&400i32.to_le_bytes());
    span[20..24].copy_from_slice(&0x000000FFu32.to_le_bytes());
    out.extend_from_slice(&span);
    out.extend_from_slice(blob);
    out
}

fn text_refs() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&TEXT_DEF.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out
}

fn component_text_payload(value: &str) -> Vec<u8> {
    let mut out = Vec::new();
    // The effective nested instance binds no outer properties itself; it only
    // carries one exposed text-property value for its projected text child.
    out.extend_from_slice(&[0; 12]);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&TEXT_DEF.to_le_bytes());
    out.push(1); // PROP_VALUE_TEXT
    out.extend_from_slice(&(value.len() as u32).to_le_bytes());
    out.extend_from_slice(value.as_bytes());
    out
}

fn normalized_component_text_records() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&0xA11CEu32.to_le_bytes());
    out.extend_from_slice(&0xB0Bu32.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    for (source_id, value) in [(11u32, "I"), (12u32, "WWWWWW")] {
        out.extend_from_slice(&source_id.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // core mask
        out.extend_from_slice(&SECTION_BIT_COMPONENT_PROPS.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // direct-child scope
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&1f32.to_le_bytes());
        out.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&[0; 16]);
        out.extend_from_slice(&0f32.to_le_bytes());
        out.extend_from_slice(&100f32.to_le_bytes());
        out.extend_from_slice(&60f32.to_le_bytes());
        out.extend_from_slice(&component_text_payload(value));
    }
    out
}

fn scene() -> Vec<u8> {
    let mut out = header(9);
    push(
        &mut out,
        &core(100, 0, KIND_FRAME, 500.0, 500.0, 210.0, 60.0, false, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(10, 100, KIND_FRAME, 0.0, 0.0, 210.0, 60.0, true, 0, 0),
        &[],
    );
    for (id, x) in [(11, 0.0), (12, 110.0)] {
        push(
            &mut out,
            &core(id, 10, KIND_INSTANCE, x, 0.0, 100.0, 60.0, true, 0, 30),
            &[],
        );
    }
    push(
        &mut out,
        &core(30, 100, KIND_FRAME, 0.0, 0.0, 100.0, 60.0, true, 0, 0),
        &[],
    );
    let mut source_text = text_section("BASE");
    source_text.extend_from_slice(&text_refs());
    push(
        &mut out,
        &core(
            SOURCE_TEXT,
            30,
            KIND_TEXT,
            4.0,
            4.0,
            92.0,
            52.0,
            true,
            SECTION_BIT_TEXT | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &source_text,
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            210.0,
            60.0,
            true,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &normalized_component_text_records(),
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
            52.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("BASE"),
    );
    out
}

fn state() -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(256, 96)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 256.0,
            surface_h: 96.0,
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

fn dark_ink(pixels: &(i32, i32, Vec<u8>), start_x: usize, end_x: usize) -> usize {
    let (w, h, bytes) = pixels;
    (0..*h as usize)
        .flat_map(|y| (start_x..end_x).map(move |x| (y * *w as usize + x) * 4))
        .filter(|&i| {
            bytes[i + 3] > 32 && bytes[i] < 160 && bytes[i + 1] < 160 && bytes[i + 2] < 160
        })
        .count()
}

fn assert_distinct_nested_text(label: &str, pixels: &(i32, i32, Vec<u8>)) {
    assert_eq!((pixels.0, pixels.1), (W, H), "{label}: exact Slice bounds");
    let left = dark_ink(pixels, 0, 100);
    let right = dark_ink(pixels, 110, 210);
    assert!(left > 0, "{label}: left nested text must render");
    assert!(
        right > left * 3,
        "{label}: distinct normalized component text must survive each nested scope; left={left}, right={right}"
    );
}

#[test]
fn slice_png_preserves_nested_component_text_per_normalized_record() {
    let Some(mut state) = state() else { return };
    assert_distinct_nested_text("PNG", &rgba(&export_raster(&mut state, SLICE_ID, PNG)));
}

#[test]
fn slice_jpg_preserves_nested_component_text_per_normalized_record() {
    let Some(mut state) = state() else { return };
    assert_distinct_nested_text("JPG", &rgba(&export_raster(&mut state, SLICE_ID, JPEG)));
}

#[test]
fn slice_pdf_preserves_nested_component_text_per_normalized_record() {
    let Some(mut state) = state() else { return };
    let (bytes, _) = state
        .export_node_pdf(SLICE_ID, true)
        .expect("Slice PDF export");
    assert_distinct_nested_text("PDF", &rendered_pdf(bytes));
}

#[test]
fn ordinary_non_slice_text_export_keeps_base_text() {
    let Some(mut state) = state() else { return };
    let pixels = rgba(&export_raster(&mut state, ORDINARY_TEXT_ID, PNG));
    assert_eq!((pixels.0, pixels.1), (92, 52));
    assert!(dark_ink(&pixels, 0, 92) > 0);
}
