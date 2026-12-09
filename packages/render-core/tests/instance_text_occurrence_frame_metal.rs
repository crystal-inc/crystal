//! Public frame-render oracles for nested instances and normalized text overrides.
//!
//! The render pre-pass and paint walk must derive the same cache identity from
//! override content, effective box geometry, and effective glyph stroke.

#![cfg(all(target_os = "macos", feature = "metal"))]

#[path = "support/text_fixture.rs"]
mod text_fixture;

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    INSTANCE_OVERRIDE_CORE_FLAG_HEIGHT, INSTANCE_OVERRIDE_CORE_FLAG_WIDTH, KIND_FRAME,
    KIND_INSTANCE, KIND_TEXT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y,
    OFFSET__RESERVED, OP_UPSERT, PAINT_SOLID, SECTION_BIT_INSTANCE_OVERRIDES, SECTION_BIT_STROKES,
    SECTION_BIT_TEXT, STROKE_CAP_BUTT, STROKE_POSITION_CENTER, UPSERT_CORE_SIZE,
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
    text_fixture::solid_text_section(text, 1, 18.0, 0x101010ff, 1)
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
    out.extend_from_slice(&[0; 8]); // x/y: unchanged source position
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

fn delta_records(bulk: bool, records: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&DELTA_MAGIC_BYTES);
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&(records.len() as u32).to_le_bytes());
    out.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0 }).to_le_bytes());
    for record in records {
        out.extend_from_slice(record);
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn nested_record(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    variant: u32,
    text: Option<&str>,
) -> Vec<u8> {
    let mut out = Vec::new();
    push(
        &mut out,
        &core(
            id,
            parent,
            kind,
            x,
            y,
            120.0,
            80.0,
            if text.is_some() { SECTION_BIT_TEXT } else { 0 },
            variant,
        ),
        &text.map(text_section).unwrap_or_default(),
    );
    out
}

fn nested_scene() -> Vec<u8> {
    delta_records(
        true,
        &[
            nested_record(10, 0, KIND_FRAME, 6000.0, 6000.0, 0, None),
            nested_record(20, 0, KIND_FRAME, 7000.0, 7000.0, 0, None),
            nested_record(12, 10, KIND_INSTANCE, 0.0, 0.0, 20, None),
            nested_record(21, 20, KIND_TEXT, 0.0, 0.0, 0, Some("I")),
            nested_record(30, 0, KIND_INSTANCE, 10.0, 10.0, 10, None),
            nested_record(31, 0, KIND_INSTANCE, 150.0, 10.0, 10, None),
            nested_record(32, 0, KIND_INSTANCE, 10.0, 120.0, 10, None),
            nested_record(33, 0, KIND_INSTANCE, 150.0, 120.0, 10, None),
        ],
    )
}

fn nested_state() -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(SURFACE_W, SURFACE_H)?;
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
    assert_eq!(state.apply_deltas(&nested_scene()), 0);
    settle_nested(&mut state);
    Some(state)
}

fn settle_nested(state: &mut RenderState) {
    let clock = InstantClock::default();
    for _ in 0..40 {
        if state.render(1000.0, &clock) == FrameType::Full {
            return;
        }
    }
    panic!("nested component scene did not finish preparation");
}

#[test]
fn adding_text_to_a_nested_variant_updates_visible_outer_instances() {
    let Some(mut state) = nested_state() else {
        return;
    };
    let before = state.read_screen_rgba_for_test();
    assert!(
        count_pixels(&before, 10..120, 10..40, |r, g, b| r.min(g).min(b) < 160) > 5,
        "the original nested caption must be visible"
    );
    assert_eq!(
        state.apply_deltas(&delta_records(
            false,
            &[nested_record(
                22,
                20,
                KIND_TEXT,
                0.0,
                35.0,
                0,
                Some("NEW CAPTION")
            )]
        )),
        0
    );
    settle_nested(&mut state);
    let after = state.read_screen_rgba_for_test();
    assert!(
        count_pixels(&after, 10..130, 45..85, |r, g, b| r.min(g).min(b) < 160) > 30,
        "a caption added inside the offscreen nested variant must appear in outer instances"
    );
}

#[test]
fn reparenting_nested_text_updates_both_old_and_new_instances() {
    let Some(mut state) = nested_state() else {
        return;
    };
    assert_eq!(
        state.apply_deltas(&delta_records(
            false,
            &[
                nested_record(40, 0, KIND_FRAME, 8000.0, 8000.0, 0, None),
                nested_record(31, 0, KIND_INSTANCE, 150.0, 10.0, 40, None),
                nested_record(21, 40, KIND_TEXT, 0.0, 0.0, 0, Some("I")),
            ]
        )),
        0
    );
    settle_nested(&mut state);
    let pixels = state.read_screen_rgba_for_test();
    assert_eq!(
        count_pixels(&pixels, 10..130, 10..45, |r, g, b| r.min(g).min(b) < 160),
        0,
        "the old outer snapshot must no longer draw the reparented caption"
    );
    assert!(
        count_pixels(&pixels, 150..270, 10..45, |r, g, b| r.min(g).min(b) < 160) > 5,
        "the new owner's instance must draw the moved caption"
    );
}

#[test]
fn replacing_a_nested_caption_font_updates_warm_outer_snapshots() {
    let Some(mut state) = nested_state() else {
        return;
    };
    let before = state.read_screen_rgba_for_test();
    state.register_font(
        1,
        1,
        include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
    settle_nested(&mut state);
    let warm = state.read_screen_rgba_for_test();
    // The same scene and registered face, with all old snapshots discarded,
    // provide an independent public-render oracle for font invalidation.
    assert_eq!(state.apply_deltas(&nested_scene()), 0);
    settle_nested(&mut state);
    let fresh = state.read_screen_rgba_for_test();
    assert!(
        before != fresh,
        "the replacement face must change the visible glyph"
    );
    assert!(
        warm == fresh,
        "nested font replacement must match a fresh render, including outer snapshots"
    );
}

#[test]
fn a_dormant_outer_variant_picks_up_nested_edits_when_instances_return() {
    let Some(mut state) = nested_state() else {
        return;
    };
    let positions = [
        (30, 10.0, 10.0),
        (31, 150.0, 10.0),
        (32, 10.0, 120.0),
        (33, 150.0, 120.0),
    ];
    let detached: Vec<_> = positions
        .iter()
        .map(|&(id, x, y)| nested_record(id, 0, KIND_FRAME, x, y, 0, None))
        .collect();
    assert_eq!(state.apply_deltas(&delta_records(false, &detached)), 0);
    settle_nested(&mut state);
    assert_eq!(
        state.apply_deltas(&delta_records(
            false,
            &[nested_record(
                22,
                20,
                KIND_TEXT,
                0.0,
                35.0,
                0,
                Some("RETURNED")
            ),]
        )),
        0
    );
    settle_nested(&mut state);
    let attached: Vec<_> = positions
        .iter()
        .map(|&(id, x, y)| nested_record(id, 0, KIND_INSTANCE, x, y, 10, None))
        .collect();
    assert_eq!(state.apply_deltas(&delta_records(false, &attached)), 0);
    settle_nested(&mut state);
    let pixels = state.read_screen_rgba_for_test();
    assert!(
        count_pixels(&pixels, 10..130, 45..85, |r, g, b| r.min(g).min(b) < 160) > 30,
        "a cached outer summary must follow nested edits while nobody uses the outer variant"
    );
}

#[test]
fn retargeting_a_nested_instance_replaces_its_outer_caption() {
    let Some(mut state) = nested_state() else {
        return;
    };
    assert_eq!(
        state.apply_deltas(&delta_records(
            false,
            &[
                nested_record(40, 0, KIND_FRAME, 8000.0, 8000.0, 0, None),
                nested_record(41, 40, KIND_TEXT, 0.0, 35.0, 0, Some("SWAPPED")),
                nested_record(12, 10, KIND_INSTANCE, 0.0, 0.0, 40, None),
            ]
        )),
        0
    );
    settle_nested(&mut state);
    let pixels = state.read_screen_rgba_for_test();
    assert_eq!(
        count_pixels(&pixels, 10..130, 10..40, |r, g, b| r.min(g).min(b) < 160),
        0,
        "the old target caption must disappear"
    );
    assert!(
        count_pixels(&pixels, 10..130, 45..85, |r, g, b| r.min(g).min(b) < 160) > 30,
        "the new target caption must be prepared and painted"
    );
}

#[test]
fn deleting_then_reusing_nested_text_id_never_restores_the_old_caption() {
    let Some(mut state) = nested_state() else {
        return;
    };
    let mut remove = vec![render_core::delta::generated_layout_v2::OP_REMOVE, 0, 0, 0];
    remove.extend_from_slice(&4u32.to_le_bytes());
    remove.extend_from_slice(&21u32.to_le_bytes());
    assert_eq!(state.apply_deltas(&delta_records(false, &[remove])), 0);
    settle_nested(&mut state);
    assert_eq!(
        state.apply_deltas(&delta_records(
            false,
            &[nested_record(
                21,
                20,
                KIND_TEXT,
                0.0,
                35.0,
                0,
                Some("REUSED")
            ),]
        )),
        0
    );
    settle_nested(&mut state);
    let pixels = state.read_screen_rgba_for_test();
    assert_eq!(
        count_pixels(&pixels, 10..130, 10..40, |r, g, b| r.min(g).min(b) < 160),
        0
    );
    assert!(
        count_pixels(&pixels, 10..130, 45..85, |r, g, b| r.min(g).min(b) < 160) > 30,
        "ID reuse must not restore the old paragraph or snapshot"
    );
}

#[test]
fn font_replacement_updates_dormant_snapshots_before_instances_return() {
    let Some(mut state) = nested_state() else {
        return;
    };
    let before = state.read_screen_rgba_for_test();
    let positions = [
        (30, 10.0, 10.0),
        (31, 150.0, 10.0),
        (32, 10.0, 120.0),
        (33, 150.0, 120.0),
    ];
    let detached: Vec<_> = positions
        .iter()
        .map(|&(id, x, y)| nested_record(id, 0, KIND_FRAME, x, y, 0, None))
        .collect();
    assert_eq!(state.apply_deltas(&delta_records(false, &detached)), 0);
    // No render between detach, font replacement and reattachment: snapshot
    // pruning must not be required for resource invalidation to be correct.
    state.register_font(
        1,
        1,
        include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
    let attached: Vec<_> = positions
        .iter()
        .map(|&(id, x, y)| nested_record(id, 0, KIND_INSTANCE, x, y, 10, None))
        .collect();
    assert_eq!(state.apply_deltas(&delta_records(false, &attached)), 0);
    settle_nested(&mut state);
    let warm = state.read_screen_rgba_for_test();
    assert_eq!(state.apply_deltas(&nested_scene()), 0);
    settle_nested(&mut state);
    let fresh = state.read_screen_rgba_for_test();
    assert!(
        before != fresh,
        "the replacement face must change visible glyphs"
    );
    assert!(warm == fresh, "font arrival must invalidate dormant outer snapshots without depending on a render between mutations");
}

#[test]
fn repeated_nested_variants_prepare_every_caption_across_partial_frames() {
    let mut state =
        nested_state().expect("Metal device required for nested preparation regression");
    let mut records = vec![
        nested_record(10, 0, KIND_FRAME, 6000.0, 6000.0, 0, None),
        nested_record(20, 0, KIND_FRAME, 7000.0, 7000.0, 0, None),
        nested_record(12, 10, KIND_INSTANCE, 0.0, 0.0, 20, None),
        nested_record(30, 0, KIND_INSTANCE, 10.0, 10.0, 10, None),
        nested_record(31, 0, KIND_INSTANCE, 150.0, 10.0, 10, None),
        nested_record(32, 0, KIND_INSTANCE, 10.0, 120.0, 20, None),
        nested_record(33, 0, KIND_INSTANCE, 150.0, 120.0, 20, None),
        nested_record(22, 10, KIND_TEXT, 0.0, 35.0, 0, Some("Outer")),
        nested_record(2, 0, KIND_TEXT, 0.0, 0.0, 0, Some("Direct")),
        nested_record(90, 0, KIND_FRAME, 8000.0, 8000.0, 0, None),
        nested_record(91, 90, KIND_TEXT, 0.0, 0.0, 0, Some("Unreferenced")),
    ];
    // More captions than one frame can prepare. Both outer references reach
    // the same nested captions that the two direct inner references also use.
    for id in 100..180 {
        records.push(nested_record(
            id,
            20,
            KIND_TEXT,
            0.0,
            0.0,
            0,
            Some(&format!("Caption {id}")),
        ));
    }
    assert_eq!(state.apply_deltas(&delta_records(true, &records)), 0);
    assert_eq!(
        state.render(1000.0, &InstantClock::default()),
        FrameType::Partial
    );
    assert!(
        (100..180).any(|id| state.text_layout_snapshot(id).is_empty()),
        "the fixture must leave actual caption work for a later frame"
    );
    settle_nested(&mut state);
    let ids: Vec<_> = [2, 22].into_iter().chain(100..180).collect();
    let nested: Vec<_> = ids
        .iter()
        .map(|&id| state.text_layout_snapshot(id))
        .collect();
    assert!(
        nested.iter().all(|snapshot| !snapshot.is_empty()),
        "shared and nested references must eventually prepare every required caption"
    );
    assert!(
        state.text_layout_snapshot(91).is_empty(),
        "an unrelated offscreen definition must not enter the preparation set"
    );

    // Directly rendered source captions provide a public layout oracle with
    // neither repeated references nor nested variant expansion involved.
    let mut direct = vec![
        nested_record(2, 0, KIND_TEXT, 0.0, 0.0, 0, Some("Direct")),
        nested_record(22, 0, KIND_TEXT, 0.0, 35.0, 0, Some("Outer")),
    ];
    for id in 100..180 {
        direct.push(nested_record(
            id,
            0,
            KIND_TEXT,
            0.0,
            0.0,
            0,
            Some(&format!("Caption {id}")),
        ));
    }
    assert_eq!(state.apply_deltas(&delta_records(true, &direct)), 0);
    settle_nested(&mut state);
    for (&id, expected) in ids.iter().zip(nested) {
        assert_eq!(
            state.text_layout_snapshot(id),
            expected,
            "caption {id} must have the same layout through direct and nested references"
        );
    }
}

#[test]
fn font_arrival_and_resize_finish_caption_preparation_after_viewport_reentry() {
    let mut state = nested_state().expect("Metal device required for text preparation lifecycle");
    let mut records = vec![nested_record(
        2,
        0,
        KIND_TEXT,
        0.0,
        0.0,
        0,
        Some("Direct caption with wrapping words"),
    )];
    for id in 100..180 {
        records.push(nested_record(
            id,
            20,
            KIND_TEXT,
            0.0,
            0.0,
            0,
            Some(&format!("Caption {id}")),
        ));
    }
    assert_eq!(state.apply_deltas(&delta_records(false, &records)), 0);
    settle_nested(&mut state);
    let before_font = state.text_layout_snapshot(2);
    assert!(!before_font.is_empty());

    // Leave and re-enter the working set with valid paragraphs still retained.
    state.set_viewport(
        -20000.0,
        -20000.0,
        1.0,
        SURFACE_W as f32,
        SURFACE_H as f32,
        1.0,
    );
    settle_nested(&mut state);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE_W as f32, SURFACE_H as f32, 1.0);
    settle_nested(&mut state);
    assert_eq!(state.text_layout_snapshot(2), before_font);

    // Font registration invalidates payloads without changing source text IDs.
    // More than one frame's worth of cold captions must finish on later frames.
    state.register_font(
        1,
        1,
        include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
    assert_eq!(
        state.render(1000.0, &InstantClock::default()),
        FrameType::Partial
    );
    assert!((100..180).any(|id| state.text_layout_snapshot(id).is_empty()));
    settle_nested(&mut state);
    assert!((100..180).all(|id| !state.text_layout_snapshot(id).is_empty()));
    let after_font = state.text_layout_snapshot(2);
    assert_ne!(after_font, before_font);

    // Effective width remains part of paragraph validity after membership reuse.
    assert!(state.set_modifier_box(2, 0.0, 0.0, 35.0, 80.0, 0.0, 0.0, false));
    settle_nested(&mut state);
    assert_ne!(state.text_layout_snapshot(2), after_font);
    state.clean_modifiers();
    settle_nested(&mut state);
    assert_eq!(state.text_layout_snapshot(2), after_font);
}

#[test]
fn live_tile_repaints_preserve_a_recorded_export_on_the_same_context() {
    use render_core::render::engine::{ExportOutcome, RegionExportRequest};
    const WIDTH: i32 = 1024;
    const HEIGHT: i32 = 512;
    const REQUEST: RegionExportRequest = RegionExportRequest {
        viewport_x: 0.0,
        viewport_y: 0.0,
        scale: 1.0,
        width: WIDTH as f32,
        height: HEIGHT as f32,
        dpr: 1.0,
        background_rgb: 0x00f6_f7f8,
    };

    fn export_scene(changed: bool) -> Vec<u8> {
        let mut bytes = scene();
        // Reuse the real normalized text/stroke occurrence fixture, extending
        // its instances across multiple live tiles without another wire encoder.
        for col in 0..6u32 {
            push(
                &mut bytes,
                &core(
                    40 + col,
                    0,
                    KIND_INSTANCE,
                    col as f32 * 180.0 + if changed { 13.0 } else { 0.0 },
                    250.0,
                    130.0,
                    160.0,
                    0,
                    10,
                ),
                &[],
            );
        }
        bytes[6..10].copy_from_slice(&10u32.to_le_bytes());
        bytes
    }
    fn finish_live(state: &mut RenderState) {
        state.set_fast_mode(false);
        let clock = InstantClock::default();
        let mut quiet = 0;
        for _ in 0..100 {
            let frame = state.render(1000.0, &clock);
            let metrics = render_core::metrics::frame_metrics();
            if frame == FrameType::Full
                && metrics.tiles_pending_remaining == 0
                && metrics.text_nodes_laid_out == 0
                && metrics.blank_visible_tiles == 0
            {
                quiet += 1;
            } else {
                quiet = 0;
            }
            if quiet == 24 {
                return;
            }
        }
        panic!("live multi-tile scene did not settle");
    }
    fn state(changed: bool) -> RenderState {
        let (ctx, screen) = render_core::platform::metal::offscreen_pair(WIDTH, HEIGHT)
            .expect("Metal device required for shared-context export regression");
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                surface_w: WIDTH as f32,
                surface_h: HEIGHT as f32,
                ..Viewport::default()
            },
        );
        render_core::testing::configure_test_background(&mut state);
        state.register_font(
            1,
            1,
            include_bytes!("../src/text/text_fonts/Inter-Regular.ttf"),
            400,
            0,
            0,
        );
        assert_eq!(state.apply_deltas(&export_scene(changed)), 0);
        finish_live(&mut state);
        state
    }
    fn finish_export(state: &mut RenderState, id: u32) -> Vec<u8> {
        assert_eq!(
            state.export_step(f64::INFINITY, &InstantClock::default()),
            FrameType::Full
        );
        match state.take_export_outcome(id) {
            Some(ExportOutcome::Completed(artifact)) => artifact.bytes,
            other => panic!("recorded export did not complete: {other:?}"),
        }
    }

    let mut whole = state(false);
    let whole_id = whole.begin_region_export(REQUEST);
    // The unbounded first step records all painting and yields before encoding.
    assert_eq!(
        whole.export_step(f64::INFINITY, &InstantClock::default()),
        FrameType::Partial
    );
    let expected = render_core::testing::decode_png_rgba(&finish_export(&mut whole, whole_id));
    assert!(expected
        .2
        .chunks_exact(4)
        .any(|p| p[0].min(p[1]).min(p[2]) < 160));

    let mut interleaved = state(false);
    let live_before = interleaved.sample_pixels(0, 0, WIDTH, HEIGHT);
    let layout_before = interleaved.text_layout_snapshot(SOURCE_TEXT);
    assert!(!layout_before.is_empty());
    let id = interleaved.begin_region_export(REQUEST);
    assert_eq!(
        interleaved.export_step(f64::INFINITY, &InstantClock::default()),
        FrameType::Partial
    );
    // Move six live instances across multiple tiles while the pinned export's
    // original scene and pending surface remain alive on this same context.
    let mut dirty = export_scene(true);
    dirty[10..12].copy_from_slice(&0u16.to_le_bytes());
    assert_eq!(interleaved.apply_deltas(&dirty), 0);
    interleaved.render(1000.0, &InstantClock::default());
    let painted = render_core::metrics::frame_metrics();
    assert!(
        painted.tiles_painted > 1 && painted.paint_walk_nodes > 0,
        "the interleave must paint real content in multiple live tiles (painted={}, walk={})",
        painted.tiles_painted,
        painted.paint_walk_nodes
    );
    finish_live(&mut interleaved);
    let live_after = interleaved.sample_pixels(0, 0, WIDTH, HEIGHT);
    assert_ne!(
        live_after, live_before,
        "instance moves must change actual live pixels"
    );
    let mut fresh_changed = state(true);
    assert_eq!(live_after, fresh_changed.sample_pixels(0, 0, WIDTH, HEIGHT));
    let layout_after = interleaved.text_layout_snapshot(SOURCE_TEXT);
    assert_eq!(layout_after[0], layout_before[0], "snapshot schema version");
    let revision_before = u64::from_le_bytes(layout_before[1..9].try_into().unwrap());
    let revision_after = u64::from_le_bytes(layout_after[1..9].try_into().unwrap());
    assert_eq!(
        revision_after,
        revision_before + 1,
        "the incremental wire upsert advances the writer-visible revision"
    );
    assert_eq!(
        &layout_after[9..],
        &layout_before[9..],
        "moving instances must preserve the source paragraph geometry"
    );
    let actual = render_core::testing::decode_png_rgba(&finish_export(&mut interleaved, id));
    assert_eq!(
        actual, expected,
        "live context-wide flushes changed the pinned export"
    );
}
