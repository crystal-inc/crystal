//! Public frame-render oracle for occurrence-specific normalized text overrides.
//!
//! The render pre-pass and paint walk must derive the same cache identity from
//! override content, effective box geometry, and effective glyph stroke.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
    KIND_FRAME, KIND_INSTANCE, KIND_TEXT, LIST_STYLE_NONE, OFFSET_BLENDMODE, OFFSET_FLAGS,
    OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W,
    OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_UPSERT, PAINT_SOLID, SECTION_BIT_INSTANCE_OVERRIDES,
    SECTION_BIT_STROKES, SECTION_BIT_TEXT, STROKE_CAP_BUTT, STROKE_POSITION_CENTER,
    TEXT_ALIGN_LEFT, TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE, VERTICAL_ALIGN_TOP,
};
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

const SURFACE_W: i32 = 300;
const SURFACE_H: i32 = 240;
const SOURCE_TEXT: u32 = 11;

#[allow(clippy::too_many_arguments)]
fn core(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    sections: u16,
    instance_variant: u32,
) -> Vec<u8> {
    let mut out = vec![0; UPSERT_CORE_SIZE];
    out[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    out[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    out[OFFSET_KIND] = kind;
    out[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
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

fn push(out: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    out.push(OP_UPSERT);
    out.extend_from_slice(&[0; 3]);
    out.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    out.extend_from_slice(core);
    out.extend_from_slice(sections);
}

fn text_section(text: &str) -> Vec<u8> {
    let text = text.as_bytes();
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
    span[8..12].copy_from_slice(&(text.len() as u32).to_le_bytes());
    span[12..16].copy_from_slice(&18f32.to_le_bytes());
    span[16..20].copy_from_slice(&400i32.to_le_bytes());
    span[20..24].copy_from_slice(&0x101010ffu32.to_le_bytes());
    out.extend_from_slice(&span);
    out.extend_from_slice(text);
    out
}

fn stroke_section(width: f32, rgba: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&1u16.to_le_bytes());
    out.push(1);
    out.push(BLEND_NORMAL);
    out.push(STROKE_POSITION_CENTER);
    out.push(STROKE_CAP_BUTT);
    out.extend_from_slice(&1f32.to_le_bytes());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.push(PAINT_SOLID);
    out.extend_from_slice(&rgba.to_le_bytes());
    out
}

fn text_occurrence_override(
    hash: u64,
    text: &str,
    width: f32,
    stroke_width: f32,
    stroke_rgba: u32,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&((hash >> 32) as u32).to_le_bytes());
    out.extend_from_slice(&(hash as u32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&SOURCE_TEXT.to_le_bytes());
    out.extend_from_slice(
        &(INSTANCE_OVERRIDE_CORE_FLAG_WIDTH | INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT).to_le_bytes(),
    );
    out.extend_from_slice(&(SECTION_BIT_STROKES | SECTION_BIT_TEXT).to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&1f32.to_le_bytes());
    out.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&[0; 16]);
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&156f32.to_le_bytes());
    out.extend_from_slice(&stroke_section(stroke_width, stroke_rgba));
    out.extend_from_slice(&text_section(text));
    out
}

fn scene() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&DELTA_MAGIC_BYTES);
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&4u32.to_le_bytes());
    out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    push(
        &mut out,
        &core(10, 0, KIND_FRAME, 0.0, 0.0, 130.0, 160.0, 0, 0),
        &[],
    );
    push(
        &mut out,
        &core(
            SOURCE_TEXT,
            10,
            KIND_TEXT,
            4.0,
            4.0,
            120.0,
            156.0,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("I"),
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            70.0,
            130.0,
            160.0,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        &text_occurrence_override(0x1111, "OVERRIDE", 120.0, 2.0, 0xe02020ff),
    );
    push(
        &mut out,
        &core(
            21,
            0,
            KIND_INSTANCE,
            150.0,
            70.0,
            130.0,
            160.0,
            SECTION_BIT_INSTANCE_OVERRIDES,
            10,
        ),
        // Deliberately reuse the normalized payload hash: the occurrence key
        // must still distinguish effective geometry and stroke.
        &text_occurrence_override(0x1111, "MMMM MMMM MMMM MMMM", 38.0, 4.0, 0x2050e0ff),
    );
    out
}

fn count_pixels(
    pixels: &[u8],
    x: std::ops::Range<usize>,
    y: std::ops::Range<usize>,
    predicate: impl Fn(u8, u8, u8) -> bool,
) -> usize {
    let mut count = 0;
    for y in y {
        for x in x.clone() {
            let offset = (y * SURFACE_W as usize + x) * 4;
            count += usize::from(predicate(
                pixels[offset],
                pixels[offset + 1],
                pixels[offset + 2],
            ));
        }
    }
    count
}

fn last_ink_row(pixels: &[u8], x: std::ops::Range<usize>) -> Option<usize> {
    (70..230).rev().find(|&y| {
        x.clone().any(|x| {
            let offset = (y * SURFACE_W as usize + x) * 4;
            pixels[offset]
                .min(pixels[offset + 1])
                .min(pixels[offset + 2])
                < 160
        })
    })
}

#[test]
fn frame_render_uses_one_occurrence_key_for_override_text_box_and_stroke() {
    let Some((ctx, screen)) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)
    else {
        eprintln!("no Metal device; skipping frame occurrence oracle");
        return;
    };
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: SURFACE_W as f32,
            surface_h: SURFACE_H as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(&scene()), 0, "fixture delta must apply");

    let clock = InstantClock::default();
    for _ in 0..12 {
        if state.render(1_000.0, &clock) == FrameType::Full {
            break;
        }
    }
    let pixels = state.read_screen_rgba_for_test();

    let base_ink = count_pixels(&pixels, 0..130, 0..60, |r, g, b| r.min(g).min(b) < 160);
    let wide_ink = count_pixels(&pixels, 0..130, 70..230, |r, g, b| r.min(g).min(b) < 160);
    assert!(
        wide_ink > base_ink * 4,
        "override content must replace base `I`: base={base_ink}, override={wide_ink}"
    );

    let wide_last = last_ink_row(&pixels, 0..130).expect("wide override ink");
    let narrow_last = last_ink_row(&pixels, 150..280).expect("narrow override ink");
    assert!(
        narrow_last >= wide_last + 30,
        "narrow override box must reflow lower: wide={wide_last}, narrow={narrow_last}"
    );

    let red = count_pixels(&pixels, 0..130, 70..230, |r, g, b| {
        r > 150 && g < 100 && b < 100
    });
    let blue = count_pixels(&pixels, 150..280, 70..230, |r, g, b| {
        b > 150 && r < 100 && g < 140
    });
    assert!(
        red > 20,
        "wide occurrence must use its red stroke, got {red} pixels"
    );
    assert!(
        blue > 20,
        "narrow occurrence must use its blue stroke, got {blue} pixels"
    );
}
