//! Public `RenderState` export oracles for resources selected only by the
//! effective painted occurrence rather than the raw source shape.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::collections::HashSet;

use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, IMAGE_FIT_FILL, KIND_FRAME, KIND_IMAGE, KIND_INSTANCE, KIND_SLICE, KIND_TEXT,
    LIST_STYLE_NONE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y,
    OFFSET__RESERVED, OP_UPSERT, SECTION_BIT_IMAGE, SECTION_BIT_INSTANCE_OVERRIDES,
    SECTION_BIT_TEXT, TEXT_ALIGN_LEFT, TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE, VERTICAL_ALIGN_TOP,
};
use render_core::render::{
    ExportOutcome, ExportStatus, InstantClock, NodeExportRequest, RenderState, Viewport,
};
use skia_safe::{
    image::CachingHint, surfaces, AlphaType, Color, ColorType, Data, EncodedImageFormat, Image,
    ImageInfo,
};

const PNG: u32 = 0;
const JPEG: u32 = 1;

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

fn image_section(asset_id: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&asset_id.to_le_bytes());
    out.push(IMAGE_FIT_FILL);
    out.extend_from_slice(&[0; 3]);
    out
}

fn normalized_image_override(source_id: u32, asset_id: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&0x0CCAu32.to_le_bytes());
    out.extend_from_slice(&0x55E7u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&source_id.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&1.0f32.to_le_bytes());
    out.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&[0; 16]);
    out.extend_from_slice(&0.0f32.to_le_bytes());
    out.extend_from_slice(&48.0f32.to_le_bytes());
    out.extend_from_slice(&48.0f32.to_le_bytes());
    out.extend_from_slice(&image_section(asset_id));
    out
}

fn ordinary_image_override_scene() -> Vec<u8> {
    let mut out = header(4);
    push(
        &mut out,
        &core(100, 0, KIND_FRAME, 100.0, 100.0, 48.0, 48.0, false, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(10, 100, KIND_FRAME, 0.0, 0.0, 48.0, 48.0, true, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_IMAGE,
            0.0,
            0.0,
            48.0,
            48.0,
            true,
            SECTION_BIT_IMAGE,
            0,
        ),
        &image_section(1),
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            48.0,
            48.0,
            true,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &normalized_image_override(11, 2),
    );
    out
}

fn text_section(text: &str, font_id: u32) -> Vec<u8> {
    text_section_paragraphs(text, font_id, 1)
}

fn text_section_paragraphs(text: &str, font_id: u32, paragraphs: usize) -> Vec<u8> {
    let blob = text.as_bytes();
    let mut out = vec![
        AUTO_RESIZE_FIXED,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(
        &u16::try_from(paragraphs)
            .expect("fixture paragraph count fits the wire")
            .to_le_bytes(),
    );
    out.extend_from_slice(&[0; 2]);
    for _ in 0..paragraphs {
        out.extend_from_slice(&1u16.to_le_bytes());
        out.push(TEXT_ALIGN_LEFT);
        out.push(LIST_STYLE_NONE);
        out.extend_from_slice(&0f32.to_le_bytes());
        out.extend_from_slice(&0f32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&[0; 2]);
        let mut span = vec![0; 52];
        span[0..4].copy_from_slice(&font_id.to_le_bytes());
        span[8..12].copy_from_slice(&(blob.len() as u32).to_le_bytes());
        span[12..16].copy_from_slice(&40f32.to_le_bytes());
        span[16..20].copy_from_slice(&400i32.to_le_bytes());
        span[20..24].copy_from_slice(&0x000000FFu32.to_le_bytes());
        out.extend_from_slice(&span);
    }
    for _ in 0..paragraphs {
        out.extend_from_slice(blob);
    }
    out
}

fn slice_text_scene(font_id: u32) -> Vec<u8> {
    let mut out = header(2);
    push(
        &mut out,
        &core(
            31,
            0,
            KIND_TEXT,
            4.0,
            2.0,
            56.0,
            58.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("Ω", font_id),
    );
    push(
        &mut out,
        &core(90, 0, KIND_SLICE, 0.0, 0.0, 64.0, 64.0, true, 0, 0),
        &[],
    );
    out
}

fn normalized_text_override(source_id: u32, paragraphs: usize) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&0x7E57u32.to_le_bytes());
    out.extend_from_slice(&0xB16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&source_id.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&SECTION_BIT_TEXT.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&1.0f32.to_le_bytes());
    out.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&[0; 16]);
    out.extend_from_slice(&0.0f32.to_le_bytes());
    out.extend_from_slice(&8.0f32.to_le_bytes());
    out.extend_from_slice(&8.0f32.to_le_bytes());
    out.extend_from_slice(&text_section_paragraphs("x", 0, paragraphs));
    out
}

fn large_base_text_scene(paragraphs: usize) -> Vec<u8> {
    let mut out = header(2);
    push(
        &mut out,
        &core(
            31,
            0,
            KIND_TEXT,
            0.0,
            0.0,
            8.0,
            8.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section_paragraphs("x", 0, paragraphs),
    );
    push(
        &mut out,
        &core(90, 0, KIND_SLICE, 0.0, 0.0, 8.0, 8.0, true, 0, 0),
        &[],
    );
    out
}

fn overridden_text_scene(base_paragraphs: usize, override_paragraphs: usize) -> Vec<u8> {
    let mut out = header(5);
    push(
        &mut out,
        &core(100, 0, KIND_FRAME, 20.0, 20.0, 8.0, 8.0, false, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(10, 100, KIND_FRAME, 0.0, 0.0, 8.0, 8.0, true, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_TEXT,
            0.0,
            0.0,
            8.0,
            8.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section_paragraphs("x", 0, base_paragraphs),
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            8.0,
            8.0,
            true,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &normalized_text_override(11, override_paragraphs),
    );
    push(
        &mut out,
        &core(90, 0, KIND_SLICE, 0.0, 0.0, 8.0, 8.0, true, 0, 0),
        &[],
    );
    out
}

fn state(scene: &[u8]) -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(128, 128)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 128.0,
            surface_h: 128.0,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(scene), 0, "fixture delta must apply");
    Some(state)
}

fn drive(state: &mut RenderState, node_id: u32, format: u32) -> ExportOutcome {
    let id = state.begin_node_export(NodeExportRequest {
        node_id,
        scale: 1.0,
        format,
        quality: 100,
        contents_only: true,
    });
    let clock = InstantClock::default();
    for _ in 0..1000 {
        match state.export_status(id) {
            ExportStatus::Unknown => panic!("request {id} disappeared"),
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            ExportStatus::Completed
            | ExportStatus::Rejected
            | ExportStatus::Cancelled
            | ExportStatus::Failed
            | ExportStatus::ResourceLimit
            | ExportStatus::ResourceBytes
            | ExportStatus::SceneCycle => return state.take_export_outcome(id).expect("outcome"),
        }
    }
    panic!("export did not terminalize")
}

fn completed(outcome: ExportOutcome) -> Vec<u8> {
    match outcome {
        ExportOutcome::Completed(bytes) => bytes,
        other => panic!("expected completed export, got {other:?}"),
    }
}

fn rgba(bytes: &[u8]) -> (i32, i32, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode raster output");
    let (w, h) = (image.width(), image.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut out = vec![0; w as usize * h as usize * 4];
    assert!(image.read_pixels(&info, &mut out, w as usize * 4, (0, 0), CachingHint::Allow));
    (w, h, out)
}

fn dark_pixels(image: &(i32, i32, Vec<u8>)) -> HashSet<(i32, i32)> {
    let (width, _, pixels) = image;
    pixels
        .chunks_exact(4)
        .enumerate()
        .filter_map(|(index, pixel)| {
            let is_dark = pixel[0] < 160 && pixel[1] < 160 && pixel[2] < 160;
            is_dark.then_some((index as i32 % *width, index as i32 / *width))
        })
        .collect()
}

fn best_translated_ink_overlap(
    authored: &HashSet<(i32, i32)>,
    direct: &HashSet<(i32, i32)>,
) -> usize {
    (-16..=16)
        .flat_map(|dy| (-16..=16).map(move |dx| (dx, dy)))
        .map(|(dx, dy)| {
            authored
                .iter()
                .filter(|&&(x, y)| direct.contains(&(x + dx, y + dy)))
                .count()
        })
        .max()
        .unwrap_or(0)
}

fn solid_png(color: Color) -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((4, 4)).expect("raster surface");
    surface.canvas().clear(color);
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("encode fixture PNG")
        .as_bytes()
        .to_vec()
}

fn export_omega(font_id: u32, format: u32) -> Option<(i32, i32, Vec<u8>)> {
    let mut state = state(&slice_text_scene(font_id))?;
    state.register_font(
        1,
        1,
        include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
    state.register_font(
        2,
        2,
        include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
        400,
        0,
        1,
    );
    Some(rgba(&completed(drive(&mut state, 90, format))))
}

#[test]
fn ordinary_instance_export_prepares_normalized_image_override_asset() {
    for (format, label) in [(PNG, "PNG"), (JPEG, "JPG")] {
        let Some(mut state) = state(&ordinary_image_override_scene()) else {
            eprintln!("ordinary image override: no Metal device; skipping");
            return;
        };
        state.register_asset(1, solid_png(Color::from_rgb(24, 48, 220)));
        state.register_asset(2, solid_png(Color::from_rgb(224, 32, 32)));

        let (w, h, pixels) = rgba(&completed(drive(&mut state, 20, format)));
        assert_eq!((w, h), (48, 48), "{label}: ordinary instance bounds");
        let center = &pixels[((24 * w as usize + 24) * 4)..((24 * w as usize + 24) * 4 + 4)];
        assert!(
            center[0] > 180 && center[1] < 100 && center[2] < 100,
            "{label}: ordinary instance must use normalized red asset 2, got {center:?}"
        );
    }
}

#[test]
fn slice_export_retains_registered_global_fallback_glyph() {
    for (format, label) in [(PNG, "PNG"), (JPEG, "JPG")] {
        let Some(fallback) = export_omega(1, format) else {
            eprintln!("Slice fallback glyph: no Metal device; skipping");
            return;
        };
        let direct = export_omega(2, format).expect("same Metal device remains available");
        assert_eq!((fallback.0, fallback.1), (64, 64));
        assert_eq!((direct.0, direct.1), (64, 64));

        let fallback_ink = dark_pixels(&fallback);
        let direct_ink = dark_pixels(&direct);
        assert!(
            fallback_ink.len() > 20 && direct_ink.len() > 20,
            "{label}: both exports must contain a real Ω glyph"
        );
        let smaller = fallback_ink.len().min(direct_ink.len());
        let larger = fallback_ink.len().max(direct_ink.len());
        assert!(
            smaller * 10 >= larger * 9,
            "{label}: fallback and direct Ω must have comparable ink area"
        );
        assert!(
            best_translated_ink_overlap(&fallback_ink, &direct_ink) * 10 >= smaller * 9,
            "{label}: Ω authored in Latin-only Lobster must use the registered global Inter glyph while keeping authored line metrics"
        );
    }
}

#[test]
fn slice_large_effective_base_text_has_typed_resource_limit() {
    let Some(mut state) = state(&large_base_text_scene(520)) else {
        eprintln!("large base text: no Metal device; skipping");
        return;
    };
    assert!(
        matches!(drive(&mut state, 90, PNG), ExportOutcome::ResourceBytes),
        "a large effective base layout must fail with the typed working-set limit"
    );
}

#[test]
fn slice_oversized_override_only_text_has_typed_resource_limit() {
    let Some(mut state) = state(&overridden_text_scene(1, 520)) else {
        eprintln!("large override text: no Metal device; skipping");
        return;
    };
    assert!(
        matches!(drive(&mut state, 90, PNG), ExportOutcome::ResourceBytes),
        "an override-only layout above the bounded working set must fail with the typed limit"
    );
}

#[test]
fn slice_small_effective_override_does_not_admit_huge_physical_base_text() {
    let Some(mut state) = state(&overridden_text_scene(520, 1)) else {
        eprintln!("small effective override: no Metal device; skipping");
        return;
    };
    let bytes = completed(drive(&mut state, 90, PNG));
    let pixels = rgba(&bytes);
    assert_eq!((pixels.0, pixels.1), (8, 8));
}
