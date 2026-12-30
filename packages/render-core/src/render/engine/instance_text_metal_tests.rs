//! A promoted component must still show its text.
//!
//! Metal-gated because a variant snapshot is baked into a GPU render target:
//! the promotion path does not exist without one.

#![cfg(all(target_os = "macos", feature = "metal"))]

use crate::render::{FrameType, InstantClock, RenderState, Viewport};
use crate::scene::paint_data::{
    BlendMode, Fill, LetterSpacingUnit, LineHeightUnit, ListStyle, Paint, TextAlign, TextCase,
    TextDecoration,
};
use crate::scene::shape::{Kind, Shape};
use crate::text::doc::{TextData, TextParagraph, TextSpan};

use super::tiles::update_subtree_tiles;

const SIZE: i32 = 900;
const VARIANT: u32 = 10;
const LABEL: u32 = 11;
/// One more than the promotion threshold, so the group is promoted. Derived from
/// the constant rather than written out: retuning the threshold must not quietly
/// turn these into tests of the inline path, which draws text either way.
const INSTANCES: u32 = super::snapshot_variants::VARIANT_SNAPSHOT_MIN_INSTANCES + 1;

fn frame(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Frame,
        x,
        y,
        w,
        h,
        opacity: 1.0,
        visible: true,
        ..Shape::default()
    }
}

fn white_fill() -> Vec<Fill> {
    vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: Paint::Solid { rgba: 0xFFFFFFFF },
    }]
}

/// A black label inside the variant: the thing a component with a caption has.
fn label(parent: u32) -> Shape {
    label_at(LABEL, parent, 6.0, 6.0, 160.0, 40.0, 28.0)
}

/// The same label, placed and sized by the caller.
fn label_at(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, font_size: f32) -> Shape {
    label_saying(id, parent, x, y, w, h, font_size, "Label")
}

/// The same label again, with the caller's string in it.
#[allow(clippy::too_many_arguments)]
fn label_saying(
    id: u32,
    parent: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    font_size: f32,
    text: &str,
) -> Shape {
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::default(),
        line_height: 0.0,
        line_height_unit: LineHeightUnit::default(),
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };
    Shape {
        id,
        parent,
        kind: Kind::Text,
        x,
        y,
        w,
        h,
        opacity: 1.0,
        visible: true,
        text: Some(TextData {
            paragraphs: vec![TextParagraph {
                align: TextAlign::default(),
                list_style: ListStyle::default(),
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans: vec![span],
            }],
            ..Default::default()
        }),
        ..Shape::default()
    }
}

/// Darkest pixel in a box: glyphs are black on white, so a box holding text
/// reads far darker than one holding only the card's fill.
fn darkest(state: &mut RenderState, x: i32, y: i32, w: i32, h: i32) -> u8 {
    let px = state.sample_pixels(x, y, w, h);
    px.chunks(4).map(|c| c[0]).min().unwrap_or(255)
}

/// Darkest pixel inside the first instance's caption box, with the component
/// definition placed at `(variant_x, variant_y)`. `None` = no Metal device.
fn label_ink_of_first_instance(variant_x: f32, variant_y: f32) -> Option<(u8, u32)> {
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!("instance text: no Metal device; skipping");
        return None;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIZE as f32,
        surface_h: SIZE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    crate::testing::configure_test_background(&mut state);

    // The component: a white card with a black label.
    let mut variant = frame(VARIANT, 0, variant_x, variant_y, 180.0, 60.0);
    variant.fills = white_fill();
    state.pool.upsert(variant);
    state.pool.upsert(label(VARIANT));

    // Enough instances to cross the promotion threshold, which is the whole
    // point: the same component below the threshold renders correctly, so a
    // count is what decides whether the caption survives.
    for i in 0..INSTANCES {
        let mut inst = frame(
            1000 + i,
            0,
            40.0,
            40.0 + f32::from(i as u16) * 120.0,
            180.0,
            60.0,
        );
        inst.kind = Kind::Instance;
        inst.instance_variant = Some(VARIANT);
        state.pool.upsert(inst);
    }
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        update_subtree_tiles(&mut state, id);
    }

    let clock = InstantClock::new();
    let mut bakes = 0u32;
    for _ in 0..40 {
        let frame_type = state.render(1000.0, &clock);
        bakes += crate::metrics::frame_metrics().instance_rebakes;
        if matches!(frame_type, FrameType::Full) {
            break;
        }
    }

    // The first instance's card sits at (40, 40); its label is drawn 6px in.
    Some((darkest(&mut state, 44, 44, 150, 40), bakes))
}

#[test]
fn a_promoted_component_still_shows_its_label() {
    let Some((ink, bakes)) = label_ink_of_first_instance(0.0, 0.0) else {
        return;
    };
    assert!(
        bakes > 0,
        "the group was not promoted, so this proves nothing about the bake"
    );
    assert!(
        ink < 100,
        "a promoted component must still draw its label: darkest pixel in the caption box was {ink}, \
         which is the card fill with no glyphs on it",
    );
}

/// The editor's actual layout: the main component lives somewhere else on the
/// canvas, usually far off screen, while its instances are what the user is
/// looking at. Nothing inside the visible area belongs to the variant, so a
/// text pass that lays out only what the viewport query returns leaves the
/// variant's caption unmeasured, and the bake that follows draws a blank card.
#[test]
fn a_promoted_component_off_screen_still_shows_its_label() {
    let Some((ink, bakes)) = label_ink_of_first_instance(6000.0, 6000.0) else {
        return;
    };
    assert!(
        bakes > 0,
        "the group was not promoted, so this proves nothing about the bake"
    );
    assert!(
        ink < 100,
        "a component parked off screen must still draw its label through its instances: \
         darkest pixel in the caption box was {ink}, which is the card fill with no glyphs on it",
    );
}

/// A component with more captions than the text pre-pass measures in one frame.
///
/// The pre-pass works to a deadline and a per-frame cap, so the first frame
/// leaves some of these unmeasured. That is ordinary; what must not happen is
/// the bake running anyway, because its output is CACHED: the instances would
/// go on blitting a card with holes in it for as long as the snapshot stays
/// valid, which no later frame repairs.
#[test]
fn a_bake_waits_for_captions_the_text_pass_has_not_measured_yet() {
    blank_caption_boxes_after_settling(INSTANCES, 0.0);
}

/// The same component used ONCE, which is below the promotion threshold, so its
/// single instance paints through the inline walk rather than a bake.
///
/// The pre-pass measures the captions over several frames either way. What
/// differs is who repaints when one catches up: a bake dirties the instances it
/// belongs to, and the inline path has nothing of the kind; the caption lives
/// inside a component parked off canvas, so re-deriving ITS tiles dirties a
/// region nobody is looking at.
#[test]
fn a_component_used_once_still_shows_every_caption_once_settled() {
    blank_caption_boxes_after_settling(1, 6000.0);
}

fn blank_caption_boxes_after_settling(instances: u32, component_at: f32) {
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!("instance text: no Metal device; skipping");
        return;
    };
    // One more label than the pre-pass will measure in a single frame, so at
    // least one is guaranteed to be deferred past the first bake opportunity.
    let labels = super::text_nodes::MAX_TEXT_LAYOUTS_PER_FRAME + 6;
    const COLS: u32 = 10;
    const CELL_W: f32 = 80.0;
    const CELL_H: f32 = 40.0;
    let rows = labels.div_ceil(COLS);

    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIZE as f32,
        surface_h: SIZE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    crate::testing::configure_test_background(&mut state);

    let mut variant = frame(
        VARIANT,
        0,
        component_at,
        component_at,
        COLS as f32 * CELL_W,
        rows as f32 * CELL_H,
    );
    variant.fills = white_fill();
    state.pool.upsert(variant);
    for i in 0..labels {
        let (col, row) = (i % COLS, i / COLS);
        state.pool.upsert(label_at(
            100 + i,
            VARIANT,
            f32::from(col as u16) * CELL_W + 4.0,
            f32::from(row as u16) * CELL_H + 4.0,
            CELL_W - 8.0,
            CELL_H - 8.0,
            20.0,
        ));
    }
    // One instance on screen; the rest parked off it. Promotion counts every
    // instance, so the group is promoted while only one card is under the lens.
    for i in 0..instances {
        let far = if i == 0 { 0.0 } else { 6000.0 };
        let mut inst = frame(
            1000 + i,
            0,
            20.0 + far,
            20.0,
            COLS as f32 * CELL_W,
            rows as f32 * CELL_H,
        );
        inst.kind = Kind::Instance;
        inst.instance_variant = Some(VARIANT);
        state.pool.upsert(inst);
    }
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        update_subtree_tiles(&mut state, id);
    }

    let clock = InstantClock::new();
    for _ in 0..80 {
        if matches!(state.render(1000.0, &clock), FrameType::Full) {
            break;
        }
    }

    // Every caption box, on the one visible card.
    let blank: Vec<u32> = (0..labels)
        .filter(|i| {
            let (col, row) = (i % COLS, i / COLS);
            let x = 20 + (col * CELL_W as u32) as i32 + 4;
            let y = 20 + (row * CELL_H as u32) as i32 + 4;
            darkest(&mut state, x, y, CELL_W as i32 - 8, CELL_H as i32 - 8) >= 100
        })
        .collect();
    assert!(
        blank.is_empty(),
        "a settled frame must show every caption of the component: {} of {labels} boxes \
         held nothing but card fill (first few: {:?})",
        blank.len(),
        &blank[..blank.len().min(6)],
    );
}

/// A component whose caption is a PROPERTY, overridden identically by every
/// instance of it.
///
/// The bake used to render no text at all, so a group carrying a characters
/// override was excluded from promotion: the inline path was the only one that
/// could draw the overridden string. Now that the bake gets the same layouts the
/// tile walk does, including the per-(node, string) override layouts, the
/// exclusion would only mean a slower path for the same picture.
#[test]
fn a_promoted_component_shows_the_string_its_instances_override() {
    assert_promoted_override_caption(false);
}

#[test]
fn a_promoted_component_shows_the_normalized_text_its_instances_override() {
    assert_promoted_override_caption(true);
}

fn assert_promoted_override_caption(normalized: bool) {
    const CAPTION_PROP: u32 = 77;
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!("instance text: no Metal device; skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIZE as f32,
        surface_h: SIZE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    crate::testing::configure_test_background(&mut state);

    // The component is parked off screen and its own caption is BLANK, so any
    // ink inside an instance can only have come from the override.
    let mut variant = frame(VARIANT, 0, 6000.0, 6000.0, 180.0, 60.0);
    variant.fills = white_fill();
    state.pool.upsert(variant);
    let mut caption = label_saying(LABEL, VARIANT, 6.0, 6.0, 160.0, 40.0, 28.0, "    ");
    caption.component_prop_refs = Some([None, Some(CAPTION_PROP), None]);
    state.pool.upsert(caption);

    // Every instance overrides it with the SAME string, so they stay one group
    // and the group is promoted on count alone.
    for i in 0..INSTANCES {
        let mut inst = frame(
            1000 + i,
            0,
            40.0,
            40.0 + f32::from(i as u16) * 120.0,
            180.0,
            60.0,
        );
        inst.kind = Kind::Instance;
        inst.instance_variant = Some(VARIANT);
        if normalized {
            inst.instance_overrides = Some(crate::scene::shape::InstanceOverrides {
                hash: 42,
                records: vec![crate::scene::shape::InstanceNodeOverride {
                    source_id: LABEL,
                    section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
                    text: label_saying(LABEL, VARIANT, 6.0, 6.0, 160.0, 40.0, 28.0, "Hello").text,
                    ..Default::default()
                }],
            });
        } else {
            inst.component_props = Some(vec![(
                CAPTION_PROP,
                crate::scene::shape::PropValue::Text("Hello".into()),
            )]);
        }
        state.pool.upsert(inst);
    }
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        update_subtree_tiles(&mut state, id);
    }

    let clock = InstantClock::new();
    let mut bakes = 0u32;
    for _ in 0..40 {
        let frame_type = state.render(1000.0, &clock);
        bakes += crate::metrics::frame_metrics().instance_rebakes;
        if matches!(frame_type, FrameType::Full) {
            break;
        }
    }

    // Without this the test would pass on the inline path too, and prove nothing
    // about the bake.
    assert!(
        bakes > 0,
        "the group was not promoted, so this proves nothing about the bake"
    );
    let ink = darkest(&mut state, 44, 44, 150, 40);
    assert!(
        ink < 100,
        "a promoted component must draw the caption its instances override it with: \
         darkest pixel in the caption box was {ink}, and the component's own caption is blank",
    );
}

#[test]
fn glyphs_outside_the_caption_box_survive_instance_promotion() {
    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(SIZE, SIZE).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    let mut variant = frame(VARIANT, 0, 30., 30., 140., 12.);
    variant.clip_content = false;
    state.pool.upsert(variant);
    state
        .pool
        .upsert(label_saying(LABEL, VARIANT, 2., 4., 140., 8., 64., "Ag"));
    for i in 0..INSTANCES {
        let mut inst = frame(100 + i, 0, 30. + i as f32 * 180., 500., 140., 12.);
        inst.kind = Kind::Instance;
        inst.instance_variant = Some(VARIANT);
        state.pool.upsert(inst);
    }
    super::tiles::reindex_grid(&mut state);
    let clock = InstantClock::new();
    for _ in 0..32 {
        state.render(1000., &clock);
    }
    assert!(state.snapshot_pool.variant_count() > 0);
    let original = state.sample_pixels(30, 50, 140, 50);
    let instance = state.sample_pixels(30, 520, 140, 50);
    assert!(
        original.chunks_exact(4).any(|px| px[0] < 100),
        "the original must paint ink below the caption box"
    );
    assert_eq!(
        original
            .iter()
            .zip(&instance)
            .filter(|(a, b)| a != b)
            .count(),
        0,
        "the same glyph crosses into the tile below a promoted instance"
    );
}

#[test]
fn inline_instance_culls_its_overridden_caption_with_the_paragraph_it_draws() {
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};
    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(SIZE, SIZE).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    let mut variant = frame(VARIANT, 0, 5000., 0., 180., 8.);
    variant.clip_content = false;
    state.pool.upsert(variant);
    state
        .pool
        .upsert(label_saying(LABEL, VARIANT, 0., 0., 180., 8., 12., "i"));
    let reference = label_saying(300, 0, 250., 470., 180., 8., 120., "Ag");
    let mut instance = frame(100, 0, 40., 470., 180., 8.);
    instance.kind = Kind::Instance;
    instance.instance_variant = Some(VARIANT);
    instance.instance_overrides = Some(InstanceOverrides {
        hash: 42,
        records: vec![InstanceNodeOverride {
            source_id: LABEL,
            section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
            text: reference.text.clone(),
            ..Default::default()
        }],
    });
    state.pool.upsert(instance);
    state.pool.upsert(reference);
    super::tiles::reindex_grid(&mut state);
    let clock = InstantClock::new();
    for _ in 0..32 {
        state.render(1000., &clock);
    }
    assert_eq!(
        state.snapshot_pool.variant_count(),
        0,
        "requires inline instance paint"
    );
    let expected = state.sample_pixels(250, 520, 180, 90);
    let actual = state.sample_pixels(40, 520, 180, 90);
    assert!(expected.chunks_exact(4).any(|px| px[0] < 100));
    assert_eq!(
        expected.iter().zip(&actual).filter(|(a, b)| a != b).count(),
        0,
        "the override's ink must continue into the second tile"
    );
}

/// A caption ADDED to a component after its instances are already on screen.
///
/// The variant's facts, including which text it draws, are cached across
/// frames, and only a delta drops them. Dropping only the entries a delta made
/// stale is what keeps an edit from re-walking every component in the file, but
/// it means an eviction that misses this variant leaves the new caption out of
/// the text pass forever: never measured, so never baked, so never seen.
#[test]
fn a_caption_added_to_a_component_reaches_the_instances_already_on_screen() {
    const SECOND: u32 = 12;
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!("instance text: no Metal device; skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIZE as f32,
        surface_h: SIZE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    crate::testing::configure_test_background(&mut state);

    // Off screen, so the only way its text is measured is through the instances.
    let mut variant = frame(VARIANT, 0, 6000.0, 6000.0, 180.0, 120.0);
    variant.fills = white_fill();
    state.pool.upsert(variant);
    state.pool.upsert(label(VARIANT));
    for i in 0..INSTANCES {
        let mut inst = frame(
            1000 + i,
            0,
            40.0,
            40.0 + f32::from(i as u16) * 160.0,
            180.0,
            120.0,
        );
        inst.kind = Kind::Instance;
        inst.instance_variant = Some(VARIANT);
        state.pool.upsert(inst);
    }
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        update_subtree_tiles(&mut state, id);
    }
    let clock = InstantClock::new();
    for _ in 0..40 {
        if matches!(state.render(1000.0, &clock), FrameType::Full) {
            break;
        }
    }
    assert!(
        darkest(&mut state, 44, 44, 150, 40) < 100,
        "precondition: the component's first caption is on screen",
    );

    // The edit: a second caption below the first, applied the way a delta does.
    state
        .pool
        .upsert(label_at(SECOND, VARIANT, 6.0, 56.0, 160.0, 40.0, 28.0));
    super::tiles::update_subtree_tiles(&mut state, SECOND);
    super::delta::invalidate_stale_variants(
        &mut state,
        &crate::scene::apply_delta_v2::AppliedDelta {
            upserted: vec![SECOND],
            ..Default::default()
        },
    );
    for _ in 0..40 {
        if matches!(state.render(1000.0, &clock), FrameType::Full) {
            break;
        }
    }

    let ink = darkest(&mut state, 44, 94, 150, 40);
    assert!(
        ink < 100,
        "a caption added to a component must reach its instances: darkest pixel below the \
         first one was {ink}, so the new label was never measured or never baked",
    );
}

/// A component edited while nothing uses it, then used again.
///
/// The per-variant facts are a cached summary of the component's subtree, and
/// the delta path drops the ones an edit made stale by walking INSTANCE links.
/// A component with no instances has none to walk, so an edit made in that
/// window names nothing, and the summary is still there, describing the
/// component as it was, when someone drags a fresh instance out of it.
///
/// Detach the last instance, add a caption, place a new instance: the ordinary
/// way a component gets a label. Detaching leaves the node in the scene (it
/// just stops being an instance) so there is no removal to fall back on, and
/// the edit has to be attributed by the subtree it lands in.
#[test]
fn a_component_edited_while_nothing_used_it_still_renders_its_new_caption() {
    const SECOND_CAPTION: u32 = 13;
    let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(SIZE, SIZE) else {
        eprintln!("instance text: no Metal device; skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SIZE as f32,
        surface_h: SIZE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::new(ctx, screen, viewport);
    crate::testing::configure_test_background(&mut state);

    // Off canvas, so its text is only ever measured through an instance.
    let mut variant = frame(VARIANT, 0, 6000.0, 6000.0, 180.0, 120.0);
    variant.fills = white_fill();
    state.pool.upsert(variant);
    state.pool.upsert(label(VARIANT));
    let mut instance = frame(1000, 0, 40.0, 40.0, 180.0, 120.0);
    instance.kind = Kind::Instance;
    instance.instance_variant = Some(VARIANT);
    state.pool.upsert(instance);
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        update_subtree_tiles(&mut state, id);
    }
    let clock = InstantClock::new();
    let settle = |state: &mut RenderState| {
        for _ in 0..40 {
            if matches!(state.render(1000.0, &clock), FrameType::Full) {
                break;
            }
        }
    };
    settle(&mut state);
    assert!(
        darkest(&mut state, 44, 44, 150, 40) < 100,
        "precondition: the component's first caption is on screen",
    );

    // Detach it: the node stays, it just stops being an instance of anything.
    let mut detached = frame(1000, 0, 40.0, 40.0, 180.0, 120.0);
    detached.fills = white_fill();
    state.pool.upsert(detached);
    super::tiles::update_subtree_tiles(&mut state, 1000);
    super::delta::invalidate_stale_variants(
        &mut state,
        &crate::scene::apply_delta_v2::AppliedDelta {
            upserted: vec![1000],
            ..Default::default()
        },
    );
    settle(&mut state);

    // The edit nobody is looking at.
    state.pool.upsert(label_at(
        SECOND_CAPTION,
        VARIANT,
        6.0,
        56.0,
        160.0,
        40.0,
        28.0,
    ));
    super::tiles::update_subtree_tiles(&mut state, SECOND_CAPTION);
    super::delta::invalidate_stale_variants(
        &mut state,
        &crate::scene::apply_delta_v2::AppliedDelta {
            upserted: vec![SECOND_CAPTION],
            ..Default::default()
        },
    );

    // And it is used again, somewhere the detached node is not.
    let mut fresh = frame(1001, 0, 40.0, 240.0, 180.0, 120.0);
    fresh.kind = Kind::Instance;
    fresh.instance_variant = Some(VARIANT);
    state.pool.upsert(fresh);
    super::tiles::update_subtree_tiles(&mut state, 1001);
    super::delta::invalidate_stale_variants(
        &mut state,
        &crate::scene::apply_delta_v2::AppliedDelta {
            upserted: vec![1001],
            ..Default::default()
        },
    );
    settle(&mut state);

    let ink = darkest(&mut state, 44, 294, 150, 40);
    assert!(
        ink < 100,
        "a caption added while the component was unused must render once it is used \
         again: darkest pixel below the first one was {ink}, so the cached summary of \
         the component was never dropped",
    );
}

#[test]
fn placing_a_new_scene_is_not_a_zoom_gesture() {
    struct Fixed(f64);
    impl crate::render::Clock for Fixed {
        fn now_ms(&self) -> f64 {
            self.0
        }
    }

    for placement in 0..=2 {
        let Some((ctx, screen)) = crate::platform::metal::offscreen_pair(256, 256) else {
            return;
        };
        let mut state = RenderState::new(
            ctx,
            screen,
            Viewport {
                scale: 1.0,
                dpr: 2.0,
                surface_w: 256.0,
                surface_h: 256.0,
                ..Viewport::default()
            },
        );
        crate::testing::configure_test_background(&mut state);
        state.set_settle_quiet_ms(100.0);
        if placement != 0 {
            state.render(16.0, &Fixed(0.0));
            if placement == 2 {
                assert_eq!(
                    state.apply_deltas(&crate::testing::delta::bulk_header(0)),
                    0
                );
            }
            state.set_viewport(12.0, 12.0, 0.12, 256.0, 256.0, 2.0);
            if placement == 1 {
                assert_eq!(
                    state.apply_deltas(&crate::testing::delta::bulk_header(0)),
                    0
                );
            }
        }

        // The text pre-pass may need several frames. A stationary continuation
        // must never skip the newly eligible instance snapshot as a zoom sweep.
        for _ in 0..2 {
            state.render(16.0, &Fixed(10.0));
        }
        assert!(!super::snapshot_variants::is_mid_zoom_sweep(&state));
        assert_eq!(state.settle_due_ms(), None);
        state.set_viewport(12.0, 12.0, 0.25, 256.0, 256.0, 2.0);
        state.render(16.0, &Fixed(20.0));
        assert!(super::snapshot_variants::is_mid_zoom_sweep(&state));
        assert_eq!(state.settle_due_ms(), Some(120.0));
    }
}
