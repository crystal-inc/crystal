//! Test-only helpers (image comparison, golden-update env). Exposed as a pub
//! module so both integration tests (render_core::testing::…) and in-crate
//! unit tests (crate::testing::…) can use it.
use skia_safe::{Data, Image};

pub mod export_fixture;

/// Whether the test run asked to (re)generate golden baselines. Only a truthy
/// value counts: `UPDATE_GOLDEN=0` / empty does NOT regenerate, so an
/// accidentally-exported-but-disabled variable can't silently rewrite goldens.
pub fn golden_update_requested() -> bool {
    matches!(std::env::var("UPDATE_GOLDEN").as_deref(), Ok(v) if !v.is_empty() && v != "0")
}

/// The four world corners of an upright-or-rotated chrome box, as the hover
/// CONTOUR the wire now carries.
///
/// The hover outline stopped being a box: it traces the hovered element's own
/// shape, and an element the hit test has no contour for hands over the corners
/// of its box through the same field. These fixtures outline plain rectangles,
/// so this is what the producer would send for one: the same rotate-about-the-
/// centre placement `device_corners` did when the record was a box.
pub fn hover_box_contour(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
) -> Vec<crate::scene::chrome_state::ChromeContourVertex> {
    use crate::scene::chrome_state::ChromeContourVertex;
    let (cx, cy) = (x + w * 0.5, y + h * 0.5);
    let (sin, cos) = rotation.sin_cos();
    [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
        .into_iter()
        .enumerate()
        .map(|(index, (px, py))| {
            let (ox, oy) = (px - cx, py - cy);
            ChromeContourVertex {
                ax: cx + ox * cos - oy * sin,
                ay: cy + ox * sin + oy * cos,
                starts_sub_path: index == 0,
                ..ChromeContourVertex::default()
            }
        })
        .collect()
}

/// The deterministic reference frame shared by the `metal_window` example and
/// the `golden_metal` offscreen test (vertical gradient + 3 proportional rects;
/// no text: text is phase 5). ONE drawing routine so the interactive example
/// and the golden can't drift apart. GPU-independent: takes any Skia canvas.
pub fn draw_reference_frame(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use crate::render::paints::clamped_straight_gradient;
    use skia_safe::{gradient, Color, Color4f, Matrix, Paint, Point, Rect};

    canvas.clear(Color::WHITE);

    // Vertical gradient background.
    let mut bg = Paint::default();
    bg.set_anti_alias(true);
    let bg_colors = [
        Color4f::from(Color::from_rgb(40, 60, 120)),
        Color4f::from(Color::from_rgb(180, 60, 90)),
    ];
    bg.set_shader(gradient::shaders::linear_gradient(
        (Point::new(0.0, 0.0), Point::new(0.0, h)),
        &clamped_straight_gradient(&bg_colors, &[0.0, 1.0]),
        None::<&Matrix>,
    ));
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w, h), &bg);

    // Three solid rects laid out proportionally across the canvas.
    let colors = [
        Color4f::new(0.95, 0.85, 0.20, 1.0),
        Color4f::new(0.20, 0.80, 0.50, 1.0),
        Color4f::new(0.90, 0.30, 0.30, 1.0),
    ];
    let rect_w = w * 0.20;
    let rect_h = h * 0.30;
    let gap = w * 0.05;
    let total = rect_w * 3.0 + gap * 2.0;
    let start_x = (w - total) / 2.0;
    let y = (h - rect_h) / 2.0;
    for (i, c) in colors.iter().enumerate() {
        let x = start_x + (rect_w + gap) * i as f32;
        let mut paint = Paint::new(*c, None);
        paint.set_anti_alias(true);
        canvas.draw_rect(Rect::from_xywh(x, y, rect_w, rect_h), &paint);
    }
}

/// P1 stroke-dash golden: three dashed strokes exercising every dash route;
/// (a) a rounded rect with a dashed CENTER stroke, (b) a round-cap "dotted"
/// ellipse (`[0, gap]` + round cap → dots), and (c) a sharp rect with a dashed
/// OUTSIDE stroke (which forces the offscreen-layer route, since a dash needs
/// real stroke geometry, not the drrect fast path). Each is drawn through the
/// production per-stroke paint path (`draw_shape_strokes` reads `stroke.dash` /
/// `stroke.dash_phase` / `stroke.cap` off the wire mirror). GPU-agnostic.
pub fn draw_stroke_dash(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::strokes::draw_shape_strokes;
    use crate::scene::modifiers::EffectiveLocal;
    use crate::scene::paint_data::{Paint, Stroke, StrokeCap, StrokePosition};
    use crate::scene::shape::{Kind, Shape};

    canvas.clear(skia_safe::Color::WHITE);

    let dashed_stroke = |rgba: u32,
                         width: f32,
                         position: StrokePosition,
                         cap: StrokeCap,
                         dash: Vec<f32>|
     -> Stroke {
        Stroke {
            visible: true,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            position,
            cap,
            opacity: 1.0,
            width,
            dash,
            dash_phase: 0.0,
            paint: Paint::Solid { rgba },
            border_contour: None,
        }
    };

    let draw = |canvas: &skia_safe::Canvas, shape: Shape| {
        let eff = EffectiveLocal::from_shape(&shape);
        canvas.save();
        canvas.translate((shape.x, shape.y));
        draw_shape_strokes(
            canvas,
            &shape,
            &eff,
            1.0,
            false,
            crate::render::lod::EdgeAntiAlias::ALWAYS,
        );
        canvas.restore();
    };

    // (a) rounded rect, dashed center stroke (blue).
    draw(
        canvas,
        Shape {
            id: 1,
            kind: Kind::Rect,
            x: 24.0,
            y: 24.0,
            w: 90.0,
            h: 64.0,
            corner_radius: [14.0; 4],
            strokes: vec![dashed_stroke(
                0x2266EEFF,
                4.0,
                StrokePosition::Center,
                StrokeCap::Butt,
                vec![14.0, 8.0],
            )],
            ..Shape::default()
        },
    );

    // (b) ellipse, round-cap "dotted" stroke (red): [0, gap] + round cap.
    draw(
        canvas,
        Shape {
            id: 2,
            kind: Kind::Ellipse,
            x: 142.0,
            y: 24.0,
            w: 90.0,
            h: 64.0,
            strokes: vec![dashed_stroke(
                0xEE3333FF,
                6.0,
                StrokePosition::Center,
                StrokeCap::Round,
                vec![0.0, 16.0],
            )],
            ..Shape::default()
        },
    );

    // (c) sharp rect, dashed OUTSIDE stroke (green): the layer route.
    draw(
        canvas,
        Shape {
            id: 3,
            kind: Kind::Rect,
            x: 70.0,
            y: 132.0,
            w: 116.0,
            h: 80.0,
            strokes: vec![dashed_stroke(
                0x22AA55FF,
                6.0,
                StrokePosition::Outside,
                StrokeCap::Butt,
                vec![16.0, 10.0],
            )],
            ..Shape::default()
        },
    );
}

/// The shared "tiny scene" delta: a single BULK buffer carrying ONE visible rect
/// at (10,10) 80×60 with a solid AMBER fill, id `RECT_ID` (1). Assembled
/// from the PUBLIC generated layout constants so it stays in lockstep with the
/// wire layout. Shared by the `metal_window` example (seeds + cursor-drags the
/// rect) and the `render_host_metal` integration tests (was a per-file copy).
/// Goldens keep their own local scene builders.
///
/// Returns `(buffer, rect_id)`: the id lets the example target the rect with
/// `set_modifier` for the cursor-follow drag (visual proof of the modifier
/// channel). The fill is included (a fill-less rect draws nothing; see
/// `render::paint::fills`) so the rect is actually visible on screen; the tests
/// only assert the buffer applies cleanly and sample the background, so the fill
/// is inert to them.
pub fn tiny_scene_delta_v2() -> (Vec<u8>, u32) {
    use crate::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
        SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
    };

    const RECT_ID: u32 = 1;
    const AMBER: u32 = 0xF5A623FF; // 0xRRGGBBAA

    // 12-byte header: magic, version, record count = 1, BULK flag.
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    // One solid-fill item: 8-byte item header + 5-byte solid paint.
    let mut fills = Vec::new();
    fills.extend_from_slice(&1u16.to_le_bytes()); // count
    fills.push(1); // visible
    fills.push(BLEND_NORMAL);
    fills.extend_from_slice(&[0u8; 2]); // pad
    fills.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
    fills.push(PAINT_SOLID);
    fills.extend_from_slice(&AMBER.to_le_bytes());

    // Schema-generated CORE block with the FILLS section bit set.
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&RECT_ID.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&10.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&80.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&60.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());

    // UPSERT record: op + 3 pad + bodyLen, then core, then the fills section.
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + fills.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&fills);
    (buf, RECT_ID)
}

/// A `cols × rows` grid of solid-filled rects as one BULK delta-v2 buffer.
///
/// The single-rect fixture above is enough to prove a buffer applies, but not to
/// make a frame COST anything: a test that wants to read a real paint time needs
/// the renderer to actually have work to do, or it measures clock noise and
/// calls it a measurement. Each cell is 40×40 on a 50px pitch with an
/// alternating fill, so the painted area scales with the grid and the caller
/// picks how expensive the frame should be.
pub fn grid_scene_delta_v2(cols: u32, rows: u32) -> Vec<u8> {
    use crate::delta::generated_layout_v2::{
        BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
        KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
        OFFSET_OPACITY, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
        SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
    };

    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&(cols * rows).to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());

    for row in 0..rows {
        for col in 0..cols {
            // A fill-less rect draws nothing, so every cell carries one.
            let rgba: u32 = if (row + col) % 2 == 0 {
                0x3366_CCFF
            } else {
                0xCC66_33FF
            };
            let mut fills = Vec::new();
            fills.extend_from_slice(&1u16.to_le_bytes()); // count
            fills.push(1); // visible
            fills.push(BLEND_NORMAL);
            fills.extend_from_slice(&[0u8; 2]); // pad
            fills.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
            fills.push(PAINT_SOLID);
            fills.extend_from_slice(&rgba.to_le_bytes());

            let mut core = vec![0u8; UPSERT_CORE_SIZE];
            let id = 1 + row * cols + col;
            core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
            core[OFFSET_KIND] = KIND_RECT;
            core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
            core[OFFSET_BLENDMODE] = BLEND_NORMAL;
            core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&(col as f32 * 50.0 + 4.0).to_le_bytes());
            core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&(row as f32 * 50.0 + 4.0).to_le_bytes());
            core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&40.0f32.to_le_bytes());
            core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&40.0f32.to_le_bytes());
            core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
            core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
                .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());

            buf.push(OP_UPSERT);
            buf.extend_from_slice(&[0u8; 3]);
            buf.extend_from_slice(&((UPSERT_CORE_SIZE + fills.len()) as u32).to_le_bytes());
            buf.extend_from_slice(&core);
            buf.extend_from_slice(&fills);
        }
    }
    buf
}

/// The B.1 text golden: lay out + paint ONE paragraph ("The quick brown fox",
/// bundled Inter `inter-400-normal` 24px black) into `canvas`, exercising the
/// production layout-then-paint split (`layout_text` → `paint_text`). Like
/// `draw_reference_frame`, it's GPU-agnostic (takes any Skia canvas) so the same
/// routine runs under the offscreen Metal golden. The layout runs ONCE here
/// (the pre-pass's job); `paint_text` only blits the cached paragraph.
pub fn draw_text_single(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: "The quick brown fox".to_string(),
        font_size: 24.0,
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
    let text = TextData {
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
    };

    // PRE-PASS step: lay out ONCE at a fixed box width.
    let cached = layout_text(&fonts, &text, 220.0, f32::MAX, 1, None);
    // PAINT step: blit the cached paragraph at a known origin (no layout).
    paint_text(canvas, &cached, 16.0, 24.0, 0.0, 1.0);
}

/// The B.2 text-marks golden: ONE paragraph whose runs exercise the per-run
/// mark mapping added in `span_to_text_style`; regular 400, bold 700 (the
/// `wght` variable axis must make it visibly heavier), synthetic italic, a
/// wide letter-spacing run, and a red colored run. Like `draw_text_single` it
/// runs the production layout-then-paint split and is GPU-agnostic.
pub fn draw_text_marks(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // A span builder defaulting every field; callers override the few they test.
    let span = |text: &str,
                alias: &str,
                weight: i32,
                italic: bool,
                color: u32,
                letter_spacing: f32,
                ls_unit: LetterSpacingUnit| TextSpan {
        font_id: 0,
        font_alias: alias.to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: 22.0,
        font_weight: weight,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: color },
        }],
        letter_spacing,
        letter_spacing_unit: ls_unit,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::default(),
        italic,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let spans = vec![
        // regular 400
        span(
            "Reg ",
            "inter-400-normal",
            400,
            false,
            0x000000FF,
            0.0,
            LetterSpacingUnit::Px,
        ),
        // bold 700: proven heavier than 400 only if the wght axis applies.
        span(
            "Bold ",
            "inter-700-normal",
            700,
            false,
            0x000000FF,
            0.0,
            LetterSpacingUnit::Px,
        ),
        // synthetic italic (roman variable Inter → Skia skews it).
        span(
            "Ital ",
            "inter-400-italic",
            400,
            true,
            0x000000FF,
            0.0,
            LetterSpacingUnit::Px,
        ),
        // wide letter spacing (px).
        span(
            "Wide ",
            "inter-400-normal",
            400,
            false,
            0x000000FF,
            6.0,
            LetterSpacingUnit::Px,
        ),
        // colored run (red).
        span(
            "Red",
            "inter-400-normal",
            400,
            false,
            0xFF0000FF,
            0.0,
            LetterSpacingUnit::Px,
        ),
    ];

    let text = TextData {
        paragraphs: vec![TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans,
        }],
        ..Default::default()
    };

    // PRE-PASS: lay out ONCE at a wide box (single line). PAINT: blit cached.
    let cached = layout_text(&fonts, &text, 240.0, f32::MAX, 1, None);
    paint_text(canvas, &cached, 12.0, 24.0, 0.0, 1.0);
}

/// The B.3 line-height + alignment golden. Stacks four paragraphs to make both
/// new behaviors visible: a px line-height block (roomy), a percent line-height
/// block (roomy, less than px), an auto line-height block (tight font metrics),
/// and a JUSTIFIED block in a fixed-width box (inter-word slack stretches every
/// line but the last to both edges). Paragraphs 1–3 wrap to multiple lines (the
/// box is narrow) so the per-line spacing difference between px/percent and auto
/// is unmistakable. GPU-agnostic, runs the production layout-then-paint split.
pub fn draw_text_lineheight(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // A span builder defaulting every field; callers set text + line height.
    let span = |text: &str, line_height: f32, lh_unit: LineHeightUnit| TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: 16.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height,
        line_height_unit: lh_unit,
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let para = |align: TextAlign, span: TextSpan| TextParagraph {
        align,
        list_style: ListStyle::default(),
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans: vec![span],
    };

    // The narrow box paragraphs 1–3 lay out into (wraps them to 2+ lines so the
    // per-LINE spacing difference is visible within each block) AND the box the
    // justified paragraph stretches across.
    let box_w = 150.0_f32;

    // Each paragraph is laid out into its OWN TextData so they get independent
    // line heights; we stack them vertically by hand to control the gaps. The
    // text is long enough to wrap so the intra-block line spacing shows.
    let lh_px = TextData {
        paragraphs: vec![para(
            TextAlign::Left,
            span("px line height wraps wide", 34.0, LineHeightUnit::Px),
        )],
        ..Default::default()
    };
    let lh_pct = TextData {
        paragraphs: vec![para(
            TextAlign::Left,
            span("percent line height wraps", 170.0, LineHeightUnit::Percent),
        )],
        ..Default::default()
    };
    let lh_auto = TextData {
        paragraphs: vec![para(
            TextAlign::Left,
            span("auto line height wraps tight", 0.0, LineHeightUnit::Auto),
        )],
        ..Default::default()
    };
    let justified = TextData {
        paragraphs: vec![para(
            TextAlign::Justify,
            span(
                "justify stretches lines to both edges",
                0.0,
                LineHeightUnit::Auto,
            ),
        )],
        ..Default::default()
    };

    let cached_px = layout_text(&fonts, &lh_px, box_w, f32::MAX, 1, None);
    let cached_pct = layout_text(&fonts, &lh_pct, box_w, f32::MAX, 1, None);
    let cached_auto = layout_text(&fonts, &lh_auto, box_w, f32::MAX, 1, None);
    let cached_just = layout_text(&fonts, &justified, box_w, f32::MAX, 1, None);

    // Stack them top-to-bottom, each starting just below the previous block.
    let x = 8.0_f32;
    let mut y = 4.0_f32;
    for cached in [&cached_px, &cached_pct, &cached_auto, &cached_just] {
        paint_text(canvas, cached, x, y, 0.0, 1.0);
        y += cached.total_height + 6.0;
    }
}

/// The B.4 text-decoration golden: one paragraph per decoration variant, stacked
/// vertically; underline, strikethrough, underline+strike (combined), a wavy
/// underline, a dotted underline, a custom-colored (red) underline on black
/// text, and a run with an explicit `decoration_offset` (exercises the D5
/// self-painted overlay: its underline sits lower than the default). Each line
/// is short + on its own paragraph so the styles read distinctly. GPU-agnostic;
/// runs the production layout-then-paint split.
pub fn draw_text_decoration(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // A span builder defaulting every field; callers set the decoration knobs.
    let span = |text: &str,
                decoration: TextDecoration,
                style: u8,
                color: u32,
                thickness: f32,
                offset: f32| TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: 20.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: TextCase::default(),
        decoration,
        decoration_style: style,
        decoration_color: color,
        decoration_thickness: thickness,
        decoration_offset: offset,
    };

    let para = |span: TextSpan| TextParagraph {
        align: TextAlign::Left,
        list_style: ListStyle::default(),
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans: vec![span],
    };

    // Each variant in its own TextData so they stack with controlled gaps.
    let blocks = [
        para(span("Underline", TextDecoration::Underline, 0, 0, 0.0, 0.0)),
        para(span(
            "Strikethrough",
            TextDecoration::Strike,
            0,
            0,
            0.0,
            0.0,
        )),
        para(span(
            "Under + strike",
            TextDecoration::UnderlineStrike,
            0,
            0,
            0.0,
            0.0,
        )),
        para(span(
            "Wavy under",
            TextDecoration::Underline,
            1,
            0,
            0.0,
            0.0,
        )),
        para(span(
            "Dotted under",
            TextDecoration::Underline,
            2,
            0,
            0.0,
            0.0,
        )),
        // Red underline on black text (custom decoration color).
        para(span(
            "Red underline",
            TextDecoration::Underline,
            0,
            0xFF0000FF,
            0.0,
            0.0,
        )),
        // D5: explicit offset pushes the self-painted underline well below the
        // baseline (thicker, too, so it's unmistakable in the golden).
        para(span(
            "Offset under",
            TextDecoration::Underline,
            0,
            0,
            3.0,
            7.0,
        )),
    ];

    let box_w = 240.0_f32;
    let cached: Vec<_> = blocks
        .iter()
        .map(|b| {
            let data = TextData {
                paragraphs: vec![b.clone()],
                ..Default::default()
            };
            layout_text(&fonts, &data, box_w, f32::MAX, 1, None)
        })
        .collect();

    let x = 8.0_f32;
    let mut y = 6.0_f32;
    for c in &cached {
        paint_text(canvas, c, x, y, 0.0, 1.0);
        y += c.total_height + 10.0;
    }
}

/// The B.5 textCase golden: four rows, each laying out the SAME source string
/// under a different `text_case` so the transform is obvious; UPPER (all caps),
/// lower (all lowercase), Title Case (each word capitalized), and small-caps
/// (the `smcp` OpenType feature → small-capital letterforms where Inter supports
/// it). GPU-agnostic; runs the production layout-then-paint split.
pub fn draw_text_case(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // Same source string per row so the transform is the only difference.
    const SRC: &str = "Hello World";

    let span = |case: TextCase| TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: SRC.to_string(),
        font_size: 22.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: case,
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let para = |span: TextSpan| TextParagraph {
        align: TextAlign::Left,
        list_style: ListStyle::default(),
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans: vec![span],
    };

    let box_w = 240.0_f32;
    let cases = [
        TextCase::Upper,
        TextCase::Lower,
        TextCase::Title,
        TextCase::SmallCaps,
    ];
    let cached: Vec<_> = cases
        .iter()
        .map(|&case| {
            let data = TextData {
                paragraphs: vec![para(span(case))],
                ..Default::default()
            };
            layout_text(&fonts, &data, box_w, f32::MAX, 1, None)
        })
        .collect();

    let x = 8.0_f32;
    let mut y = 10.0_f32;
    for c in &cached {
        paint_text(canvas, c, x, y, 0.0, 1.0);
        y += c.total_height + 14.0;
    }
}

/// The B.6 paragraph-spacing + indent + list-marker golden. Lays out, in ONE
/// `TextData` (so inter-paragraph spacing is exercised by `layout_text`): two
/// normal paragraphs separated by `paragraph_spacing`, a first-line-indented
/// paragraph, a bulleted (Dot) two-item list, and an ordered list showing
/// decimal / lower-alpha / lower-roman markers (each list has exactly ONE item
/// here, so its ordinal is "1."/"a."/"i." regardless of numbering scheme;
/// see `render::text::lists::compute_list_item_indices` for the per-list
/// sequential-numbering fix (P0 #11), exercised by its own unit tests since it
/// needs 2+ items per list to be visible). Indent + gutter push the body text
/// right of each marker.
/// GPU-agnostic; runs the production layout-then-paint split.
pub fn draw_text_lists(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    let span = |text: &str| TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: 15.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let para = |text: &str,
                list_style: ListStyle,
                list_level: u16,
                paragraph_spacing: f32,
                paragraph_indent: f32| TextParagraph {
        align: TextAlign::Left,
        list_style,
        paragraph_spacing,
        paragraph_indent,
        list_level,
        wrap_strategy: Default::default(),
        spans: vec![span(text)],
    };

    let text = TextData {
        paragraphs: vec![
            // Two normal paragraphs; the second carries spacing ABOVE it.
            para("First paragraph.", ListStyle::None, 0, 0.0, 0.0),
            para("Spaced below.", ListStyle::None, 0, 18.0, 0.0),
            // First-line indent (a leading gap before the text).
            para("Indented start.", ListStyle::None, 0, 18.0, 28.0),
            // Bulleted list (two items, same marker).
            para("Bullet one", ListStyle::Dot, 0, 12.0, 0.0),
            para("Bullet two", ListStyle::Dot, 0, 0.0, 0.0),
            // Ordered list: decimal / alpha / roman; one item each, so every
            // marker is the run's FIRST ordinal ("1." / "a." / "i.") under
            // either the old or the fixed numbering scheme (golden-neutral).
            para("Decimal item", ListStyle::Decimal, 0, 12.0, 0.0),
            para("Alpha item", ListStyle::LowerAlpha, 0, 0.0, 0.0),
            para("Roman item", ListStyle::LowerRoman, 0, 0.0, 0.0),
        ],
        ..Default::default()
    };

    // ONE layout (the spacing stacking is internal to it). PAINT blits cached
    // body paragraphs; markers lay out their 1–3 glyphs in paint.
    let cached = layout_text(&fonts, &text, 240.0, f32::MAX, 1, None);
    paint_text(canvas, &cached, 8.0, 8.0, 0.0, 1.0);
}

/// The B.7 vertical-align golden. Three FIXED-size boxes stacked vertically, each
/// with the SAME short text but a different `vertical_align` (Top / Middle /
/// Bottom). A stroked rect outlines each box so the text's position RELATIVE to
/// its box is obvious: top text hugs the box top, middle sits centered, bottom
/// sits at the box floor. The `v_offset` is computed exactly as the `paint.rs`
/// `Kind::Text` arm does (cheap, from the cached `total_height` + box height) so
/// the golden exercises the real B.7 dispatch logic. GPU-agnostic.
pub fn draw_text_valign(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase,
        TextDecoration, VerticalAlign,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;
    use skia_safe::{Color, Paint, Rect};

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: "Aligned".to_string(),
        font_size: 22.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let make = |valign: VerticalAlign| TextData {
        auto_resize: AutoResize::Fixed,
        vertical_align: valign,
        paragraphs: vec![TextParagraph {
            align: TextAlign::Left,
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![span.clone()],
        }],
        ..Default::default()
    };

    // Three fixed boxes stacked to fit the 256² golden, each tall enough to give
    // the one short text line clear vertical slack to align within.
    let box_w = 200.0_f32;
    let box_h = 72.0_f32;
    let x = 12.0_f32;
    let gap = 10.0_f32;

    let mut outline = Paint::default();
    outline.set_anti_alias(true);
    outline.set_style(skia_safe::paint::Style::Stroke);
    outline.set_stroke_width(1.0);
    outline.set_color(Color::from_rgb(150, 150, 150));

    for (i, valign) in [
        VerticalAlign::Top,
        VerticalAlign::Middle,
        VerticalAlign::Bottom,
    ]
    .into_iter()
    .enumerate()
    {
        let top = 12.0 + (box_h + gap) * i as f32;
        // The box outline so the alignment is visible relative to the box.
        canvas.draw_rect(Rect::from_xywh(x, top, box_w, box_h), &outline);

        let text = make(valign);
        let cached = layout_text(&fonts, &text, box_w, f32::MAX, 1, None);
        // SAME v_offset math as the paint.rs Kind::Text arm (FIXED box only).
        let v_offset = match valign {
            VerticalAlign::Top => 0.0,
            VerticalAlign::Middle => ((box_h - cached.total_height) / 2.0).max(0.0),
            VerticalAlign::Bottom => (box_h - cached.total_height).max(0.0),
        };
        paint_text(canvas, &cached, x, top, v_offset, 1.0);
    }
}

/// The B.8 truncation golden. TWO fixed boxes, each a long single paragraph with
/// `truncation == Ending`, exercising the two ways the line budget is reached:
///   (a) `max_lines: Some(2)` in a tall box → the budget is the maxLines cap, so
///       the text ends "…" after exactly 2 lines.
///   (b) `max_lines: None` in a box only tall enough for ~3 lines → the budget is
///       the height-fit count, so the "…" lands at the height cut.
/// Each box is outlined so the cut is obvious relative to its frame. The layout
/// runs ONCE per box (the pre-pass's job); `paint_text` only blits the cached,
/// already-truncated paragraph. GPU-agnostic.
pub fn draw_text_truncate(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase,
        TextDecoration, TextTruncation,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;
    use skia_safe::{Color, Paint, Rect};

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // A long paragraph that wraps to many lines inside the narrow box below.
    let long = "The quick brown fox jumps over the lazy dog and keeps on running \
                far past the edge of the visible box";
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: long.to_string(),
        font_size: 18.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::Px,
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };

    let make = |max_lines: Option<u32>| TextData {
        auto_resize: AutoResize::Fixed,
        truncation: TextTruncation::Ending,
        max_lines,
        paragraphs: vec![TextParagraph {
            align: TextAlign::Left,
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![span.clone()],
        }],
        ..Default::default()
    };

    let mut outline = Paint::default();
    outline.set_anti_alias(true);
    outline.set_style(skia_safe::paint::Style::Stroke);
    outline.set_stroke_width(1.0);
    outline.set_color(Color::from_rgb(150, 150, 150));

    let box_w = 220.0_f32;
    let x = 12.0_f32;

    // Box (a): maxLines = 2, in a TALL box (height never limits) → "…" after 2 lines.
    let top_a = 12.0_f32;
    let box_h_a = 100.0_f32;
    canvas.draw_rect(Rect::from_xywh(x, top_a, box_w, box_h_a), &outline);
    let cached_a = layout_text(&fonts, &make(Some(2)), box_w, box_h_a, 1, None);
    paint_text(canvas, &cached_a, x, top_a, 0.0, 1.0);

    // Box (b): no maxLines, in a SHORT box tall enough for ~3 lines → "…" at the cut.
    let top_b = top_a + box_h_a + 16.0;
    let box_h_b = 70.0_f32;
    canvas.draw_rect(Rect::from_xywh(x, top_b, box_w, box_h_b), &outline);
    let cached_b = layout_text(&fonts, &make(None), box_w, box_h_b, 1, None);
    paint_text(canvas, &cached_b, x, top_b, 0.0, 1.0);
}

/// The B.9 text-stroke golden. ONE heading-size run ("STROKE") with a visible
/// 3px black stroke over an amber fill (exercising the foreground-paint stroke
/// pass (stroke paragraphs painted UNDER the fill, peeking out around the glyph
/// edges)) AND a node-level drop shadow on the text node, exercising the
/// `paint_text_shadows` glyph-shadow path (a text node's box silhouette is None,
/// so the generic drop-shadow path casts nothing: the shadow is OF the glyphs).
/// The shadow is painted first (under the glyphs), then the stroke + fill via
/// `paint_text`. GPU-agnostic; runs the production layout-then-paint split with a
/// stroke threaded into `layout_text` exactly as the wasm pre-pass does.
pub fn draw_text_stroke(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text, paint_text_shadows, TextStroke};
    use crate::scene::paint_data::{
        BlendMode, Effect, EffectKind, LetterSpacingUnit, LineHeightUnit, ListStyle,
        StrokePosition, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-700-normal".to_string(),
        pm_start: 0,
        text: "STROKE".to_string(),
        font_size: 64.0,
        font_weight: 700,
        // Amber fill so the black stroke around the glyph edges is unmistakable.
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0xF5A623FF },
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
    let text = TextData {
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
    };

    // The v1 single stroke: black, 3px, OUTSIDE; threaded into layout exactly as
    // the wasm pre-pass extracts the first visible stroke. Outside reproduces the
    // historical 2x-under-fill behavior, so this golden stays byte-identical.
    let stroke = TextStroke {
        width: 3.0,
        color: 0x000000FF,
        position: StrokePosition::Outside,
    };
    let cached = layout_text(&fonts, &text, 320.0, f32::MAX, 1, Some(stroke));

    // A node-level drop shadow on the text node: soft, offset down-right.
    let shadow = Effect {
        program: None,
        kind: EffectKind::DropShadow,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0x000000B0, // semi-transparent black
        offset: (6.0, 6.0),
        radius: 8.0,
        spread: 0.0,
    };

    let x = 20.0_f32;
    let y = 40.0_f32;
    // Shadow first (under the glyphs), then the stroke + fill via paint_text.
    paint_text_shadows(
        canvas,
        &cached,
        x,
        y,
        0.0,
        std::slice::from_ref(&shadow),
        1.0,
    );
    paint_text(canvas, &cached, x, y, 0.0, 1.0);
}

/// Text STROKE ALIGNMENT golden: the same word painted three times, top→bottom,
/// with the three stroke positions (CENTER, INSIDE, OUTSIDE) each a thick RED
/// stroke over a BLACK fill on white so the band placement is unmistakable.
/// EXPECT: center → red straddles each glyph outline (red on BOTH sides of the
/// edge); inside → red only WITHIN the black glyphs (no red beyond their edges);
/// outside → red only AROUND the glyphs (interior stays black, the halo extends
/// OUTWARD). Proves the double-width + mask-by-fill recipe per `StrokePosition`.
/// GPU-agnostic; runs the production layout-then-paint split.
pub fn draw_text_stroke_positions(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text, TextStroke};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, StrokePosition, TextAlign, TextCase,
        TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();
    let make_text = || {
        let span = TextSpan {
            font_id: 0,
            font_alias: "inter-700-normal".to_string(),
            pm_start: 0,
            text: "Stroke".to_string(),
            font_size: 52.0,
            font_weight: 700,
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
        TextData {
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
        }
    };

    for (row, position) in [
        StrokePosition::Center,
        StrokePosition::Inside,
        StrokePosition::Outside,
    ]
    .into_iter()
    .enumerate()
    {
        let text = make_text();
        let stroke = TextStroke {
            width: 4.0,
            color: 0xFF0000FF, // opaque RED stroke
            position,
        };
        let cached = layout_text(&fonts, &text, 360.0, f32::MAX, 1, Some(stroke));
        paint_text(canvas, &cached, 24.0, 26.0 + row as f32 * 78.0, 0.0, 1.0);
    }
}

/// The B.10 font-fallback golden. HONEST SCOPE: this golden shows
/// "Hello Świat Привет"; Latin + Polish (Ś) + Cyrillic (Привет), ALL of which
/// are REAL glyphs in the bundled Inter (Inter covers Latin / Latin-Ext / Greek
/// / Cyrillic / Vietnamese). It proves the per-grapheme fallback WIRING does not
/// break normal multi-script text: a registered (non-empty) fallback chain rides
/// on every run's family list, yet Inter still owns and paints all the glyphs it
/// covers.
///
/// CJK + emoji are NOT in this golden, sourcing a Noto CJK subset + a color
/// emoji font requires network access this environment does not have, and a
/// golden showing TOFU BOXES would be a LIE (it would bake "missing glyph"
/// rectangles as if they were correct). Their rendering is instead proven by:
///   * the unit tests in `render::text` (the chain IS appended to the family
///     list, the emoji alias IS present, layout doesn't panic with a populated
///     chain), and
///   * the architecture: in PRODUCTION, CJK + emoji fonts are registered
///     dynamically via `register_font` (`is_fallback` / `is_emoji`), at which
///     point SkParagraph resolves their graphemes down this exact family list.
///
/// To exercise the append at RENDER time (not just in unit tests), we register a
/// fallback alias here (re-using the Inter bytes: Inter already covers every
/// grapheme in the string, so the fallback never actually gets consulted; its
/// only job is to make the chain non-empty so the family-list append runs in the
/// real layout path). GPU-agnostic; runs the production layout-then-paint split.
pub fn draw_text_fallback(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::text::{layout_text, paint_text};
    use crate::scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::{FontFlags, FontStore};

    canvas.clear(skia_safe::Color::WHITE);

    let mut fonts = FontStore::with_bundled();
    // Populate the fallback chain so the family-list append runs in the real
    // render path. Re-uses Inter bytes (deterministic, no network): Inter covers
    // every grapheme below, so the fallback is never consulted; it only proves the
    // chain doesn't break shaping. A genuine CJK/emoji font would slot in here in
    // production via the A.4 register_font channel.
    let inter = include_bytes!("text/text_fonts/Inter-Regular.ttf");
    fonts.register(
        inter,
        "fallback-noto",
        FontFlags {
            is_fallback: true,
            is_emoji: false,
        },
    );

    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        // Latin + Polish (Ś) + Cyrillic (Привет): all real Inter glyphs.
        text: "Hello Świat Привет".to_string(),
        font_size: 32.0,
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
    let text = TextData {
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
    };

    let cached = layout_text(&fonts, &text, 240.0, f32::MAX, 1, None);
    paint_text(canvas, &cached, 16.0, 40.0, 0.0, 1.0);
}

/// A plain-text chrome label placed on an edge: `anchor` is the world point ON
/// the edge, `tangent` is the direction the text reads along, and `normal`
/// points away from whatever the label hangs off. Gap and font size are the
/// ones every plain label in these fixtures carries.
///
/// One builder serves them all because they are one placement: a container's
/// NAME hangs off its frame's edge and a measurement NUMBER hangs off its own
/// segment by exactly this rule, differing only in accent and text.
fn edge_label(
    anchor: (f32, f32),
    tangent: (f32, f32),
    normal: (f32, f32),
    color: u32,
    text: &str,
) -> crate::scene::chrome_state::ChromeLabel {
    use crate::scene::chrome_state::{ChromeLabel, ChromeLabelAlign};
    ChromeLabel {
        anchor_x: anchor.0,
        anchor_y: anchor.1,
        tangent_x: tangent.0,
        tangent_y: tangent.1,
        normal_x: normal.0,
        normal_y: normal.1,
        gap_px: 6.0,
        font_size: 11.0,
        color,
        align: ChromeLabelAlign::Start,
        text: text.to_string(),
        fit_based_visibility: false,
        pill: None,
    }
}

/// `edge_label` on a HORIZONTAL top edge: the text reads left→right and what it
/// hangs off is below, so the outward normal points up. The upright case: a
/// container name above its frame, a measurement number above its own line.
fn top_edge_label(
    x: f32,
    y: f32,
    color: u32,
    text: &str,
) -> crate::scene::chrome_state::ChromeLabel {
    edge_label((x, y), (1.0, 0.0), (0.0, -1.0), color, text)
}

/// A distance NUMBER as the measurement producer sends it: white digits on a
/// plate of its line's colour, `gap` CSS px off its line. Above a horizontal
/// line it is centred on the midpoint; beside a vertical one it starts `gap`
/// to the right and is centred on the midpoint by the plate's height (fixtures
/// run at scale 1, so CSS px and world units agree).
fn measure_number(
    line: (f32, f32, f32, f32),
    accent: u32,
    gap: f32,
    text: &str,
) -> crate::scene::chrome_state::ChromeLabel {
    use crate::scene::chrome_state::{ChromeLabel, ChromeLabelAlign, ChromeLabelPill};
    const PAD_Y: f32 = 1.0;
    let (x1, y1, x2, y2) = line;
    let (mx, my) = ((x1 + x2) * 0.5, (y1 + y2) * 0.5);
    let pill = Some(ChromeLabelPill {
        background: accent,
        border: accent,
        pad_x: 4.0,
        pad_y: PAD_Y,
        radius: 3.0,
    });
    let base = ChromeLabel {
        color: 0xFFFFFFFF,
        fit_based_visibility: true,
        pill,
        ..edge_label((mx, my), (1.0, 0.0), (0.0, -1.0), accent, text)
    };
    if x1 == x2 && y1 != y2 {
        let half_plate = 11.0 * 2478.0 / 2048.0 / 2.0 + PAD_Y;
        ChromeLabel {
            anchor_x: mx + gap,
            anchor_y: my - half_plate,
            normal_y: 1.0,
            gap_px: 0.0,
            align: ChromeLabelAlign::Start,
            ..base
        }
    } else {
        ChromeLabel {
            gap_px: gap,
            align: ChromeLabelAlign::Center,
            ..base
        }
    }
}

/// The selection SIZE BADGE on an edge: the same placement, with the badge's own
/// gap, font size and centred alignment, in the chrome blue every fixture here
/// uses as the selection accent. That colour is the pill's BACKGROUND: the
/// paint pass draws it as plain accent glyphs, exactly like a name.
fn size_badge_label(
    anchor: (f32, f32),
    tangent: (f32, f32),
    normal: (f32, f32),
    text: &str,
) -> crate::scene::chrome_state::ChromeLabel {
    use crate::scene::chrome_state::{ChromeLabel, ChromeLabelAlign};
    ChromeLabel {
        gap_px: 8.0,
        font_size: 10.0,
        align: ChromeLabelAlign::Center,
        ..edge_label(anchor, tangent, normal, 0x0D99FFFF, text)
    }
}

/// The 7a.3 screen-space chrome golden. Builds a `ChromeState` exercising every
/// chrome kind (one selected node box (with all 8 handles), a vertical snap
/// line, a hover outline, a marquee, a container label ("Frame 1"), and a remote
/// cursor ("Ann")) and paints it via the production `paint_chrome` over a white
/// background, at a test viewport (scale 1, dpr 2). The dpr-2 viewport proves the
/// constant-device-px sizing: handles + hairlines bake at 2× CSS px regardless of
/// zoom. GPU-agnostic (takes any Skia canvas, like the text goldens).
pub fn draw_chrome_selection(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{
        ChromeBox, ChromeCursor, ChromeSelection, ChromeState, SnapLine,
    };
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);

    let fonts = FontStore::with_bundled();

    // A test viewport: scale 1, dpr 2, no pan. The 256² golden is device px, so a
    // CSS-px world box of ~90×56 at (40,60) lands well inside the frame after the
    // ×2 device factor.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![ChromeSelection {
            contour: Vec::new(),
            // World box → device (×2): (40,60) 64×40 → (80,120) 128×80.
            bbox: ChromeBox {
                x: 40.0,
                y: 60.0,
                w: 64.0,
                h: 40.0,
                rotation: 0.0,
                skew: 0.0,
            },
            uses_component_accent: false,
            is_primary: true,
            show_handles: true,
            is_drop_target: false,
            handle_mask: 0xFF, // all 8 handles
        }],
        // Vertical snap line at world x = 30 → device x = 60, spanning the height.
        snap_lines: vec![SnapLine {
            axis: 0,
            value: 30.0,
            from: 0.0,
            to: 1000.0,
            contacts: vec![],
        }],
        component_set_outlines: vec![],
        auto_layout_marks: vec![],
        scene_reveals: vec![],
        frame_growth: Default::default(),
        // A marquee in the lower-right quadrant.
        marquee: Some(ChromeBox {
            x: 70.0,
            y: 8.0,
            w: 40.0,
            h: 24.0,
            rotation: 0.0,
            skew: 0.0,
        }),
        // A hover outline on a second box.
        hover: hover_box_contour(20.0, 8.0, 36.0, 24.0, 0.0),
        hover_uses_component_accent: false,
        // Placed on the selection box's top edge, reading left→right, with its
        // outward normal pointing up out of the box. Chrome blue, opaque.
        labels: vec![top_edge_label(40.0, 60.0, 0x0D99FFFF, "Frame 1")],
        cursors: vec![ChromeCursor {
            x: 60.0,
            y: 90.0,
            color: 0xFF6B00FF, // orange, opaque
            name: "Ann".to_string(),
        }],
        corner_handles: vec![],
        path_vertices: vec![],
        measure_lines: vec![],
        remote_selections: vec![],
        pen_guides: vec![],
        layout_grids: vec![],
        selection_color: 0x0D99FFFF,           // chrome blue
        component_selection_color: 0x9747FFFF, // component purple
        theme: 1,                              // dark
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 7c.1: the OBJECT-SNAPPING guide chrome; the red full-bleed snap lines a real
/// edge/center drag produces (a vertical EDGE guide, a vertical CENTER guide, and
/// a horizontal EDGE guide), painted via the production `paint_chrome` at dpr 2
/// over a white background. EXPECT: three 1px-per-dpr red lines spanning the whole
/// viewport; two vertical (at world x = 30 and x = 96), one horizontal (world y =
/// 70): proving the snap-guide draw is the snap red, full-bleed, and projects through
/// the SAME viewport mapping the content blit uses (no swim).
pub fn draw_chrome_snap_guides(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeState, SnapLine};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![],
        // Two vertical guides (an edge at x=30 → device 60, a center at x=96 →
        // device 192) and one horizontal guide (an edge at y=70 → device 140).
        snap_lines: vec![
            SnapLine {
                axis: 0,
                value: 30.0,
                from: 0.0,
                to: 1000.0,
                contacts: vec![],
            },
            SnapLine {
                axis: 0,
                value: 96.0,
                from: 0.0,
                to: 1000.0,
                contacts: vec![],
            },
            SnapLine {
                axis: 1,
                value: 70.0,
                from: 0.0,
                to: 1000.0,
                contacts: vec![],
            },
        ],
        marquee: None,
        hover: vec![],
        hover_uses_component_accent: false,
        labels: vec![],
        cursors: vec![],
        corner_handles: vec![],
        path_vertices: vec![],
        measure_lines: vec![],
        remote_selections: vec![],
        pen_guides: vec![],
        component_set_outlines: vec![],
        auto_layout_marks: vec![],
        scene_reveals: vec![],
        frame_growth: Default::default(),
        layout_grids: vec![],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 1,
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 7b.1: the full SELECTION chrome; a MULTI-selection (two per-node light
/// outlines + a primary scope box WITH handles + the size badge on its bottom
/// edge), a ROTATED component node (purple box + purple handles), and a
/// DROP-TARGET frame (thick dashed outline). Paints via the production
/// `paint_chrome` at dpr 2.
/// EXPECT: lighter per-node outlines, a full-alpha blue scope box with white
/// constant-px handles, a filled blue "130 × 86" pill with white text centred
/// under it, a 30°-rotated purple box with purple handles, and a dashed
/// drop-target rectangle.
///
/// This is the UNROTATED badge's golden, so the whole pill has to be inside the
/// frame: a clipped one would pin its top and say nothing about its rounded
/// bottom. The rotated and diagonal cases are `draw_chrome_size_badge_rotated`
/// and `draw_chrome_size_badge_diagonal`.
pub fn draw_chrome_selection_full(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world boxes ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Two selected primitives: A at (10,10) 60×40, B at (90,66) 50×30. Combined
    // bbox spans (10,10)..(140,96) = 130×86. (World px; ×2 device.)
    //
    // The combined box stops short of the frame's lower half on purpose: the
    // size badge hangs 8 CSS px BELOW it and is another ~16 tall, so a taller
    // selection would push the pill's rounded bottom off a 256² golden and
    // leave the unrotated badge only half pinned.
    let box_a = ChromeBox {
        x: 10.0,
        y: 10.0,
        w: 60.0,
        h: 40.0,
        rotation: 0.0,
        skew: 0.0,
    };
    let box_b = ChromeBox {
        x: 90.0,
        y: 66.0,
        w: 50.0,
        h: 30.0,
        rotation: 0.0,
        skew: 0.0,
    };
    let combined = ChromeBox {
        x: 10.0,
        y: 10.0,
        w: 130.0,
        h: 86.0,
        rotation: 0.0,
        skew: 0.0,
    };

    let secondary = |bbox: ChromeBox, uses_component_accent: bool| ChromeSelection {
        contour: Vec::new(),
        bbox,
        uses_component_accent,
        is_primary: false,
        show_handles: false,
        is_drop_target: false,
        handle_mask: 0,
    };

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![
            // Drop-target frame (drawn first, behind): big dashed rect.
            ChromeSelection {
                contour: Vec::new(),
                bbox: ChromeBox {
                    x: 4.0,
                    y: 4.0,
                    w: 122.0,
                    h: 60.0,
                    rotation: 0.0,
                    skew: 0.0,
                },
                uses_component_accent: false,
                is_primary: false,
                show_handles: false,
                is_drop_target: true,
                handle_mask: 0,
            },
            // Two per-node light outlines.
            secondary(box_a, false),
            secondary(box_b, false),
            // The primary scope box WITH all 8 handles.
            ChromeSelection {
                contour: Vec::new(),
                bbox: combined.clone(),
                uses_component_accent: false,
                is_primary: true,
                show_handles: true,
                is_drop_target: false,
                handle_mask: 0xFF,
            },
            // A rotated COMPONENT node: purple box + purple handles.
            ChromeSelection {
                contour: Vec::new(),
                bbox: ChromeBox {
                    x: 60.0,
                    y: 74.0,
                    w: 44.0,
                    h: 28.0,
                    rotation: 0.52,
                    skew: 0.0,
                },
                uses_component_accent: true,
                is_primary: true,
                show_handles: true,
                is_drop_target: false,
                handle_mask: 0xFF,
            },
        ],
        component_set_outlines: vec![],
        auto_layout_marks: vec![],
        scene_reveals: vec![],
        frame_growth: Default::default(),
        snap_lines: vec![],
        marquee: None,
        hover: vec![],
        hover_uses_component_accent: false,
        // The REAL size badge for the scope box: centred on the combined box's
        // bottom edge, with its normal pointing down out of the box, so the blue
        // pill hangs the wire's gap below that edge. The text reads in CSS px in
        // production; here it states the combined world size.
        labels: vec![size_badge_label(
            (combined.x + combined.w * 0.5, combined.y + combined.h),
            (1.0, 0.0),
            (0.0, 1.0),
            "130 × 86",
        )],
        cursors: vec![],
        corner_handles: vec![],
        path_vertices: vec![],
        measure_lines: vec![],
        remote_selections: vec![],
        pen_guides: vec![],
        layout_grids: vec![],
        selection_color: 0x0D99FFFF,           // chrome blue
        component_selection_color: 0x9747FFFF, // component purple
        theme: 1,                              // dark
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 7b.2: the HOVER chrome; a 1px selection-color outline around a hovered
/// (unselected) node. Paints TWO hovered boxes via the production `paint_chrome`
/// at dpr 2: an axis-aligned one and a 30°-rotated one to prove the hover outline
/// follows the box rotation (`device_corners`). No selection / handles / labels:
/// the hover outline shows ONLY when the hovered node is not the selection (that
/// gating lives TS-side in `collectHoverChrome`); here we feed the box directly.
/// EXPECT: two thin blue rectangles (one upright, one tilted), no handles.
pub fn draw_chrome_hover(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::ChromeState;
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world boxes ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Only ONE hover box is ever live in production, but the golden draws the
    // pass twice across two paints to show both the axis-aligned and rotated look
    // in a single frame.
    let upright = ChromeState {
        animations: vec![],
        selection: vec![],
        snap_lines: vec![],
        marquee: None,
        hover: hover_box_contour(16.0, 16.0, 64.0, 40.0, 0.0),
        hover_uses_component_accent: false,
        labels: vec![],
        cursors: vec![],
        corner_handles: vec![],
        path_vertices: vec![],
        measure_lines: vec![],
        remote_selections: vec![],
        pen_guides: vec![],
        layout_grids: vec![],
        component_set_outlines: vec![],
        auto_layout_marks: vec![],
        scene_reveals: vec![],
        frame_growth: Default::default(),
        selection_color: 0x0D99FFFF,           // chrome blue
        component_selection_color: 0x9747FFFF, // component purple
        theme: 1,                              // dark
    };
    paint_chrome(canvas, &upright, &viewport, &fonts, true);

    let rotated = ChromeState {
        animations: vec![],
        selection: vec![],
        snap_lines: vec![],
        marquee: None,
        hover: hover_box_contour(60.0, 70.0, 56.0, 34.0, 0.52),
        hover_uses_component_accent: false,
        labels: vec![],
        cursors: vec![],
        corner_handles: vec![],
        path_vertices: vec![],
        measure_lines: vec![],
        remote_selections: vec![],
        pen_guides: vec![],
        layout_grids: vec![],
        component_set_outlines: vec![],
        auto_layout_marks: vec![],
        scene_reveals: vec![],
        frame_growth: Default::default(),
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 1,
    };
    paint_chrome(canvas, &rotated, &viewport, &fonts, true);
}

/// 7b.3: the CORNER-RADIUS chrome; the four inset circles you drag to round a
/// rect's corners. Paints TWO `ChromeCornerHandles` via the production
/// `paint_chrome` at dpr 2: an axis-aligned rounded rect (uniform radius 20) and
/// a rotated one (per-corner radii) to prove the inset math + box rotation. No
/// selection box is drawn here: the gating (single node + cornerRadius + ≥40px)
/// lives TS-side in `collectCornerHandlesChrome`; here we feed the handles
/// directly. EXPECT: four small white circles inset into each rect's corners.
pub fn draw_chrome_corner_radius(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeCornerHandles, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world boxes ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Axis-aligned rounded rect, uniform radius 20.
    let upright = ChromeState {
        animations: vec![],
        corner_handles: vec![ChromeCornerHandles {
            bbox: ChromeBox {
                x: 16.0,
                y: 16.0,
                w: 80.0,
                h: 56.0,
                rotation: 0.0,
                skew: 0.0,
            },
            radii: [20.0, 20.0, 20.0, 20.0],
        }],
        selection_color: 0x0D99FFFF, // chrome blue
        component_selection_color: 0x9747FFFF,
        theme: 1,
        ..ChromeState::default()
    };
    paint_chrome(canvas, &upright, &viewport, &fonts, true);

    // Rotated rect with per-corner radii: TL near zero (handle falls back to the
    // 16px floor), the rest larger.
    let rotated = ChromeState {
        animations: vec![],
        corner_handles: vec![ChromeCornerHandles {
            bbox: ChromeBox {
                x: 56.0,
                y: 86.0,
                w: 72.0,
                h: 48.0,
                rotation: 0.42,
                skew: 0.0,
            },
            radii: [0.0, 12.0, 24.0, 18.0],
        }],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 1,
        ..ChromeState::default()
    };
    paint_chrome(canvas, &rotated, &viewport, &fonts, true);
}

/// L2b: the LAYOUT-GRID overlay chrome; a frame's column/row grid drawn as
/// low-alpha world-space bands. Paints TWO `ChromeState`s via the production
/// `paint_chrome` at dpr 2: a 2-COLUMN grid (two vertical red bands with a gap
/// between them) and a single ROW band below it. The COMPUTE lives in the engine
/// (`computeGridLines`) + the TS producer (`collectLayoutGridsChrome`, which walks
/// EVERY frame-with-grids: mainstream-tool parity); here we feed the projected world bands
/// directly. EXPECT: two translucent red vertical bands (with a white gap) + one
/// translucent red horizontal band, all scaling with the world (not constant-px).
pub fn draw_chrome_layout_grids(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeLayoutGrid, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // A low-alpha red (RGBA straight `0xRRGGBBAA`): the usual grid overlay color.
    const GRID_RED: u32 = 0xFF00_0033;

    // 2-column grid: two vertical bands (x 24..48 and 72..96) spanning the frame's
    // height (y 16..96), plus one full-width row band (y 108..124). All WORLD
    // coords; the chrome pass projects with world_to_device (×2 here).
    let chrome = ChromeState {
        animations: vec![],
        layout_grids: vec![
            ChromeLayoutGrid {
                x: 24.0,
                y: 16.0,
                w: 24.0,
                h: 80.0,
                color: GRID_RED,
            },
            ChromeLayoutGrid {
                x: 72.0,
                y: 16.0,
                w: 24.0,
                h: 80.0,
                color: GRID_RED,
            },
            ChromeLayoutGrid {
                x: 24.0,
                y: 108.0,
                w: 72.0,
                h: 16.0,
                color: GRID_RED,
            },
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 1,
        ..ChromeState::default()
    };
    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 7b.4: the PATH-EDIT overlay chrome; per-vertex anchor squares + bezier
/// control-handle stub lines + circles for a path being edited. Paints TWO
/// `ChromeState`s via the production `paint_chrome` at dpr 2: an axis-aligned
/// 3-vertex path (the middle vertex carries BOTH handles) and a ROTATED 2-vertex
/// path (proving the world points land correctly under rotation: the bug-fix
/// path). The wire carries ABSOLUTE world points; the TS `collectPathEditChrome`
/// computes them via `pathEditVerticesWorld`, here we feed precomputed world
/// points directly. EXPECT: small white squares at each anchor + small white
/// circles at each handle endpoint, with thin connecting lines.
pub fn draw_chrome_pathedit(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromePathVertex, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world points ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Axis-aligned 3-vertex path: endpoints with no handles, middle vertex with
    // both an in- and out-handle (a smooth point). World points already resolved.
    let axis_aligned = ChromeState {
        animations: vec![],
        path_vertices: vec![
            ChromePathVertex {
                ax: 24.0,
                ay: 40.0,
                in_x: 0.0,
                in_y: 0.0,
                out_x: 0.0,
                out_y: 0.0,
                has_in: false,
                has_out: false,
            },
            ChromePathVertex {
                ax: 64.0,
                ay: 64.0,
                in_x: 44.0,
                in_y: 48.0,
                out_x: 84.0,
                out_y: 80.0,
                has_in: true,
                has_out: true,
            },
            ChromePathVertex {
                ax: 104.0,
                ay: 40.0,
                in_x: 0.0,
                in_y: 0.0,
                out_x: 0.0,
                out_y: 0.0,
                has_in: false,
                has_out: false,
            },
        ],
        selection_color: 0x0D99FFFF, // chrome blue
        component_selection_color: 0x9747FFFF,
        theme: 1,
        ..ChromeState::default()
    };
    paint_chrome(canvas, &axis_aligned, &viewport, &fonts, true);

    // Rotated 2-vertex path: world points that lie along a ~30° line (mimics what
    // `pathEditVerticesWorld` produces for a rotated node), the second vertex with
    // an out-handle. Proves the overlay tracks rotated geometry.
    let rotated = ChromeState {
        animations: vec![],
        path_vertices: vec![
            ChromePathVertex {
                ax: 40.0,
                ay: 120.0,
                in_x: 0.0,
                in_y: 0.0,
                out_x: 0.0,
                out_y: 0.0,
                has_in: false,
                has_out: false,
            },
            ChromePathVertex {
                ax: 92.0,
                ay: 150.0,
                in_x: 0.0,
                in_y: 0.0,
                out_x: 116.0,
                out_y: 168.0,
                has_in: false,
                has_out: true,
            },
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 1,
        ..ChromeState::default()
    };
    paint_chrome(canvas, &rotated, &viewport, &fonts, true);
}

/// 7b.5: the CONTAINER-LABELS chrome; the "Frame 1" / "Component" name text
/// on the edge each frame/section/component-set placed it against. Builds a
/// `ChromeState` with FIVE labels (no selection/handles/hover: labels only) and
/// paints via the production `paint_chrome` at dpr 2: a gray idle label, a blue
/// selected label, a purple component label, an already-ellipsized one, and one
/// on a SLANTED edge. The TS side owns eligibility / placement / ellipsis /
/// collision / LOD (covered by TS unit tests) and emits the FINAL surviving
/// labels, so this golden just proves the engine draws multiple labels with the
/// correct colors, and that each one FOLLOWS THE EDGE IT WAS GIVEN: the fifth
/// carries a tangent and normal off the axes, and its text is drawn tilted along
/// them rather than upright beside them.
/// GPU-agnostic (takes any Skia canvas, like the other chrome goldens).
pub fn draw_chrome_labels(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::ChromeState;
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // A slanted edge, ~24° off horizontal. Its normal is the tangent turned a
    // quarter-turn to point away from the box below it.
    let (sin, cos) = 0.42f32.sin_cos();

    let chrome = ChromeState {
        animations: vec![],
        labels: vec![
            // Gray idle (light-theme default `0x555555` → RGBA `0x555555FF`).
            // Anchors are staggered ~24 world units apart; at dpr 2 (×2 device)
            // all five land inside the 256² frame.
            top_edge_label(16.0, 18.0, 0x555555FF, "Frame 1"),
            // Blue selected (selection accent).
            top_edge_label(16.0, 42.0, 0x0D99FFFF, "Selected"),
            // Purple component (the component accent `0x9747FF`).
            top_edge_label(16.0, 66.0, 0x9747FFFF, "Component"),
            // Already-ellipsized (TS owns the truncation; this is the final text).
            top_edge_label(16.0, 90.0, 0x555555FF, "Long fra…"),
            // A slanted edge → the text is drawn along it, sitting off it on the
            // side its normal points.
            edge_label(
                (56.0, 116.0),
                (cos, sin),
                (sin, -cos),
                0x555555FF,
                "Rotated",
            ),
        ],
        selection_color: 0x0D99FFFF,           // chrome blue
        component_selection_color: 0x9747FFFF, // component purple
        theme: 0,                              // light
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 8c.1: container labels GATED OFF by LOD. The SAME label set as
/// `draw_chrome_labels`, but painted with the held `show_labels` flag FALSE (the
/// state a viewport below `LOD_MIN_LABEL` produces). EXPECT a blank white frame:
/// the LOD gate suppresses every container label below the threshold. All other chrome
/// (selection, handles, snap, hover, cursors) is unaffected, only labels gate,
/// but this fixture carries labels only, so the whole frame is empty.
pub fn draw_chrome_labels_gated(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::ChromeState;
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // Scale 0.15 < LOD_MIN_LABEL (0.2): the held `show_labels` flag is OFF.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 0.15,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    let chrome = ChromeState {
        animations: vec![],
        // The same two labels `draw_chrome_labels` opens with, so the only
        // difference between the goldens is the gate.
        labels: vec![
            top_edge_label(16.0, 18.0, 0x555555FF, "Frame 1"),
            top_edge_label(16.0, 42.0, 0x0D99FFFF, "Selected"),
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 0,
        ..ChromeState::default()
    };

    // show_labels = false → the LOD gate skips the whole label pass.
    paint_chrome(canvas, &chrome, &viewport, &fonts, false);
}

/// A turned selection box with its NAME on one edge and its SIZE BADGE on the
/// opposite one, both placed by the producer and both reading upright.
///
/// `rotation_deg` turns a box centred in the 256² frame; the name is anchored at
/// its rotated top-LEFT corner and the badge is centred on its bottom edge, so
/// the two sit on opposite edges the way a real selected frame shows them.
///
/// The whole point is what this side does NOT do. Both labels are handed the
/// SAME reading tangent, the top edge's own direction, even though the bottom
/// edge runs the other way, because a tangent pointing 210° would draw the badge
/// upside down and the producer has already turned it round. The two normals
/// then differ in sign, and that alone is what sends the name off one edge and
/// the badge off the other. Nothing here picks a corner, a side or an angle.
fn draw_chrome_turned_box_labels(canvas: &skia_safe::Canvas, rotation_deg: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // A box centred at (64, 64) so it stays inside the frame at any angle.
    let (half_w, half_h) = (35.0f32, 22.0f32);
    let (center_x, center_y) = (64.0f32, 64.0f32);
    let rotation = rotation_deg.to_radians();
    let (sin, cos) = rotation.sin_cos();
    // The box's own axes carried into world space.
    let axis_x = (cos, sin);
    let axis_y = (-sin, cos);
    let point = |lx: f32, ly: f32| {
        (
            center_x + axis_x.0 * lx + axis_y.0 * ly,
            center_y + axis_x.1 * lx + axis_y.1 * ly,
        )
    };

    let selection = ChromeSelection {
        contour: Vec::new(),
        bbox: ChromeBox {
            x: center_x - half_w,
            y: center_y - half_h,
            w: half_w * 2.0,
            h: half_h * 2.0,
            rotation,
            skew: 0.0,
        },
        uses_component_accent: false,
        is_primary: true,
        show_handles: true,
        is_drop_target: false,
        handle_mask: 0xFF,
    };

    // The name: anchored at the rotated top-left corner, running along the top
    // edge, with the outward normal pointing up out of the box.
    let name = edge_label(
        point(-half_w, -half_h),
        axis_x,
        (-axis_y.0, -axis_y.1),
        0x0D99FFFF,
        "Frame 1",
    );

    // The badge: centred on the bottom edge, SAME reading tangent, opposite
    // normal.
    let badge = size_badge_label(point(0.0, half_h), axis_x, axis_y, "70 × 44");

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![selection],
        labels: vec![name, badge],
        selection_color: 0x0D99FFFF, // chrome blue
        component_selection_color: 0x9747FFFF,
        theme: 0, // light
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// The size badge on a NON-RIGHT-ANGLE turn. A 30°-rotated selection
/// with its name on the top edge and its "70 × 44" pill centred under the
/// bottom one. EXPECT: a tilted blue box with white handles, blue tilted name
/// text hanging off the top edge, and a filled blue pill with white text hanging
/// off the bottom one; both slanted by the same 30° and both readable, neither
/// boxed by an upright rectangle beside its edge.
pub fn draw_chrome_size_badge_rotated(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    draw_chrome_turned_box_labels(canvas, 30.0);
}

/// The same pair at the QUADRANT BOUNDARY. At 45° the box's two axes sit
/// symmetric about the diagonal (the angle at which a producer that resolves
/// "which edge" by quadrant is one degree from changing its mind) so the name
/// and the badge land on opposite diagonal edges. EXPECT the same two labels,
/// tilted 45°, still reading the same way up as each other.
pub fn draw_chrome_size_badge_diagonal(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    draw_chrome_turned_box_labels(canvas, 45.0);
}

/// 7c.2: the LIVE-MEASUREMENT chrome; red dimension lines from a
/// dragged box to its nearest neighbors + parent edges, each with a red distance
/// NUMBER at the segment midpoint and short perpendicular end-ticks. Builds a
/// `ChromeState` with three `measure_lines` (gap to a left sibling, a top sibling,
/// and a right parent edge) plus their numbers (white on a red plate, above a
/// horizontal line and beside a vertical one), and paints via the production
/// `paint_chrome` at dpr 2. The COMPUTE lives in the engine
/// (`computeMeasurements`, TS-unit-tested); this golden proves the engine draws
/// red 1px segments + constant-px ticks + the plated numbers. GPU-agnostic.
pub fn draw_chrome_measure(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeMeasureLine, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // The dragged box (drawn as a blue selection outline for context) at (44,50)
    // 50×40 → left=44 right=94 top=50 bottom=90.
    let dragged = ChromeBox {
        x: 44.0,
        y: 50.0,
        w: 50.0,
        h: 40.0,
        rotation: 0.0,
        skew: 0.0,
    };

    // The distance NUMBER: the segment's midpoint IS its anchor, so the number
    // sits just above its own line. Measure red, straight alpha.
    let number = |line, text: &str| measure_number(line, 0xFF0000FF, 4.0, text);

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![crate::scene::chrome_state::ChromeSelection {
            contour: Vec::new(),
            bbox: dragged.clone(),
            uses_component_accent: false,
            is_primary: true,
            show_handles: false,
            is_drop_target: false,
            handle_mask: 0,
        }],
        measure_lines: vec![
            // LEFT gap: sibling right edge at x=14 → dragged left at x=44, at y=70.
            ChromeMeasureLine {
                x1: 14.0,
                y1: 70.0,
                x2: 44.0,
                y2: 70.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            },
            // TOP gap: sibling bottom at y=14 → dragged top at y=50, at x=69.
            ChromeMeasureLine {
                x1: 69.0,
                y1: 14.0,
                x2: 69.0,
                y2: 50.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            },
            // RIGHT gap: dragged right at x=94 → a neighbor left edge at x=110, at y=70.
            ChromeMeasureLine {
                x1: 94.0,
                y1: 70.0,
                x2: 110.0,
                y2: 70.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            },
        ],
        labels: vec![
            number((14.0, 70.0, 44.0, 70.0), "30"),  // left gap
            number((69.0, 14.0, 69.0, 50.0), "36"),  // top gap
            number((94.0, 70.0, 110.0, 70.0), "16"), // right gap
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 0,
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// Render the equal-spacing affordance (7c.3) for a golden: a dragged box centered
/// between two neighbors so its two X gaps equalize. The matched gaps draw as
/// snap-coloured `equal_mark` measure lines (segment + end-ticks + the small `=`
/// at midpoint), each with its number white on a snap-coloured plate, clear of
/// the `=`. Mirrors `draw_chrome_measure`'s setup. COMPUTE
/// is the engine's `computeEqualSpacing` (TS-unit-tested); this is render-only.
pub fn draw_chrome_equal_spacing(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeMeasureLine, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Dragged box left=70 right=110 (40 wide), top=50 bottom=90, at y-center=70.
    let dragged = ChromeBox {
        x: 70.0,
        y: 50.0,
        w: 40.0,
        h: 40.0,
        rotation: 0.0,
        skew: 0.0,
    };
    // Left neighbor right edge = 40 → left gap 30. Right neighbor left edge = 140 →
    // right gap 30. Gaps equal → both matched. An equal gap is part of the snap
    // that found it, so its line and number plate take the snap colour
    // (0xRRGGBBAA = 0xFF3366FF), and the plate sits further out to clear the `=`.
    let number = |line, text: &str| measure_number(line, 0xFF3366FF, 8.0, text);

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![crate::scene::chrome_state::ChromeSelection {
            contour: Vec::new(),
            bbox: dragged.clone(),
            uses_component_accent: false,
            is_primary: true,
            show_handles: false,
            is_drop_target: false,
            handle_mask: 0,
        }],
        measure_lines: vec![
            // Left equal gap: 40 → 70 at y=70, with the `=` marker.
            ChromeMeasureLine {
                x1: 40.0,
                y1: 70.0,
                x2: 70.0,
                y2: 70.0,
                start_tick: true,
                end_tick: true,
                equal_mark: true,
            },
            // Right equal gap: 110 → 140 at y=70, with the `=` marker.
            ChromeMeasureLine {
                x1: 110.0,
                y1: 70.0,
                x2: 140.0,
                y2: 70.0,
                start_tick: true,
                end_tick: true,
                equal_mark: true,
            },
        ],
        labels: vec![
            number((40.0, 70.0, 70.0, 70.0), "30"),   // left gap
            number((110.0, 70.0, 140.0, 70.0), "30"), // right gap
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 0,
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// Render Alt/Option measure-on-hover (7c.3) for a golden: a selected box + a
/// hovered box offset diagonally, with the red H + V dimension lines spanning the
/// two gaps + their distance numbers (plain measure lines, no `=` mark). COMPUTE is
/// the engine's `computeAltMeasure` (TS-unit-tested); this is render-only.
pub fn draw_chrome_alt_measure(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeMeasureLine, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Selected box left=20 right=60 top=20 bottom=60 (center 40,40).
    let selected = ChromeBox {
        x: 20.0,
        y: 20.0,
        w: 40.0,
        h: 40.0,
        rotation: 0.0,
        skew: 0.0,
    };
    // Hovered box left=100 right=140 top=110 bottom=150 (right + below).
    let hovered = ChromeBox {
        x: 100.0,
        y: 110.0,
        w: 40.0,
        h: 40.0,
        rotation: 0.0,
        skew: 0.0,
    };
    // H gap = 100 - 60 = 40 at selected center-y = 40. V gap = 110 - 60 = 50 at
    // selected center-x = 40.

    let number = |line, text: &str| measure_number(line, 0xFF0000FF, 4.0, text);

    let outline = |bbox: ChromeBox, primary: bool| crate::scene::chrome_state::ChromeSelection {
        contour: Vec::new(),
        bbox,
        uses_component_accent: false,
        is_primary: primary,
        show_handles: false,
        is_drop_target: false,
        handle_mask: 0,
    };

    let chrome = ChromeState {
        animations: vec![],
        selection: vec![
            outline(selected.clone(), true),
            outline(hovered.clone(), false),
        ],
        measure_lines: vec![
            // H dimension line: selected.right(60) → hovered.left(100) at y=40.
            ChromeMeasureLine {
                x1: 60.0,
                y1: 40.0,
                x2: 100.0,
                y2: 40.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            },
            // V dimension line: selected.bottom(60) → hovered.top(110) at x=40.
            ChromeMeasureLine {
                x1: 40.0,
                y1: 60.0,
                x2: 40.0,
                y2: 110.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            },
        ],
        labels: vec![
            number((60.0, 40.0, 100.0, 40.0), "40"), // H gap
            number((40.0, 60.0, 40.0, 110.0), "50"), // V gap
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 0,
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 7f.3: the MULTIPLAYER CURSORS chrome; two remote collaborators' interpolated
/// cursors (distinct colors + names) PLUS their colored selection boxes, drawn via
/// the production `paint_chrome` at dpr 2. The cursor draw + the colored
/// remote-selection box are the two 7f.3 additions; this golden proves multi-cursor
/// rendering, per-cursor color, the name labels, AND the dedicated colored
/// remote-selection box (each in that peer's color, distinct from the local
/// selectionRecord). The cursor POSITIONS here are the EASED output of
/// `RemoteCursorInterpolator` (a settled frame); the interpolator's gliding +
/// settling is proven by its TS unit tests. GPU-agnostic.
pub fn draw_chrome_cursors(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::chrome::paint_chrome;
    use crate::render::Viewport;
    use crate::scene::chrome_state::{ChromeBox, ChromeCursor, ChromeRemoteSelection, ChromeState};
    use crate::text::fonts::FontStore;

    canvas.clear(skia_safe::Color::WHITE);
    let fonts = FontStore::with_bundled();

    // scale 1, dpr 2, no pan: world coords ×2 to device.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };

    // Two peers: "Ann" (orange) with a selection in the upper-left, "Bob" (blue)
    // with a selection (slightly rotated) in the lower-right. Each cursor color
    // matches its selection-box color so the pairing reads.
    let ann = 0xFF6B00FFu32; // orange
    let bob = 0x0D99FFFFu32; // blue

    let chrome = ChromeState {
        animations: vec![],
        remote_selections: vec![
            ChromeRemoteSelection {
                bbox: ChromeBox {
                    x: 16.0,
                    y: 16.0,
                    w: 64.0,
                    h: 40.0,
                    rotation: 0.0,
                    skew: 0.0,
                },
                color: ann,
            },
            ChromeRemoteSelection {
                bbox: ChromeBox {
                    x: 70.0,
                    y: 80.0,
                    w: 50.0,
                    h: 34.0,
                    rotation: 0.42,
                    skew: 0.0,
                },
                color: bob,
            },
        ],
        cursors: vec![
            // Eased positions near each peer's selection box.
            ChromeCursor {
                x: 24.0,
                y: 60.0,
                color: ann,
                name: "Ann".to_string(),
            },
            ChromeCursor {
                x: 92.0,
                y: 100.0,
                color: bob,
                name: "Bob".to_string(),
            },
        ],
        selection_color: 0x0D99FFFF,
        component_selection_color: 0x9747FFFF,
        theme: 0, // light
        ..ChromeState::default()
    };

    paint_chrome(canvas, &chrome, &viewport, &fonts, true);
}

/// 9b.5: the CANVAS-BACKGROUND COLOR golden. Paints the background pass with a
/// NON-default page color (a teal `#1E6E64`) + the `Plain` pattern (dot grid
/// suppressed) at a normal zoom, proving the document's `canvasBackground.color`
/// is HONORED (not the old hardcoded grey) and that `Plain` hides the dots.
/// EXPECT: a uniform teal field, no dots. GPU-agnostic (takes any Skia canvas).
pub fn draw_background_color(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::background::{paint_background, BackgroundPattern, BackgroundState};
    use crate::render::Viewport;

    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 1.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };
    let bg = BackgroundState {
        bg_color: 0x1E6E64, // teal, clearly NOT the default #f6f7f8
        dot_color: 0xE0E0E0,
        pattern: BackgroundPattern::Plain, // dot grid off → uniform field
    };
    paint_background(canvas, &bg, &viewport);
}

/// 9b.5: the DOT-GRID golden at a NORMAL working zoom. Paints the background pass
/// with the default-ish page color + the `Dots` pattern at a zoom where the dot
/// grid is fully visible, proving the lattice draws at the LOD-folded spacing.
/// EXPECT: a light field with a regular grid of small dots. To make the dots
/// readable the viewport scale is set so the folded on-screen spacing is well
/// above the LOD floor. GPU-agnostic.
pub fn draw_background_dot_grid(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::background::{paint_background, BackgroundPattern, BackgroundState};
    use crate::render::Viewport;

    // A mid zoom, dpr 2 → the folded dot spacing clears the LOD threshold (doubles
    // up to 32 CSS px → 64 device px) so the lattice is sparse + clearly visible,
    // and the dots are at full crossfade (at/below DOT_FADE_START). This golden
    // paints only the baseline (paint_background); the pixel grid is the separate
    // overlay pass, not exercised here.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 4.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };
    let bg = BackgroundState {
        bg_color: 0xF6F7F8,
        dot_color: 0x808080, // mid-grey so the dots read against the light field
        pattern: BackgroundPattern::Dots,
    };
    paint_background(canvas, &bg, &viewport);
}

/// 9b.5: the DOT-GRID at FAR zoom-out; the LOD FOLD keeps it SPARSE. Paints the
/// background pass at a tiny scale (0.05): the on-screen dot spacing starts well
/// below the LOD threshold and the fold doubles it up until it clears 24 CSS px,
/// so the lattice stays a sparse, readable grid instead of an unreadable dense
/// fog. EXPECT: a light field with a WIDELY-spaced dot grid (the far-zoom LOD
/// thinning: faithful to the TS `drawDotGrid` fold, where dots remain drawn but
/// thinned rather than vanishing). GPU-agnostic.
pub fn draw_background_dot_grid_far(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::background::{paint_background, BackgroundPattern, BackgroundState};
    use crate::render::Viewport;

    // scale 0.05, dpr 2: 1 world unit = 0.05 CSS px; the fold doubles toward the
    // 24px LOD threshold, so on-screen dots land a constant ~24–48 CSS px apart:
    // a sparse grid no matter how far out the user zooms.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 0.05,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };
    let bg = BackgroundState {
        bg_color: 0xF6F7F8,
        dot_color: 0x808080,
        pattern: BackgroundPattern::Dots,
    };
    paint_background(canvas, &bg, &viewport);
}

/// 9b.5: the fine PIXEL-GRID golden at HIGH zoom. Paints the background at a scale
/// well above `PIXEL_GRID_FULL` (and above `DOT_FADE_END`) so the 1px world grid is
/// fully present and the dot grid has crossfaded OUT. EXPECT: a light field with
/// faint thin gridlines one world unit apart, NO dots. GPU-agnostic.
pub fn draw_background_pixel_grid(canvas: &skia_safe::Canvas, _w: f32, _h: f32) {
    use crate::render::background::{
        paint_background, paint_pixel_grid_overlay, BackgroundPattern, BackgroundState,
    };
    use crate::render::Viewport;

    // scale 20, dpr 2: the pixel-grid OVERLAY is fully present (presence == 1) and
    // the dot grid has crossfaded OUT (dot_crossfade(20) == 0). One world unit = 20
    // CSS px = 40 device px → ~6 visible gridlines across 256². Mirrors a real
    // frame: the baseline pass (bg color, no dots) then the overlay drawn on top.
    let viewport = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale: 20.0,
        dpr: 2.0,
        surface_w: 256.0,
        surface_h: 256.0,
    };
    let bg = BackgroundState {
        bg_color: 0xF6F7F8,
        dot_color: 0x202020, // dark so the 15%-alpha lines read against the field
        pattern: BackgroundPattern::Dots,
    };
    paint_background(canvas, &bg, &viewport);
    paint_pixel_grid_overlay(canvas, &bg, &viewport);
}

/// P3 Task 4: a program fill golden. One rounded rect whose only fill is a
/// registered program returning opaque red, painted through the ordinary walk
/// on white. EXPECT: a red rounded rect; the program's pixels are clipped by
/// the node's silhouette, so the four corners stay white.
pub fn draw_program_fill_solid(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::paint::paint_export_roots;
    use crate::render::programs::{LivePrograms, ProgramDef, ProgramFrame, ProgramStore, Role};
    use crate::render::{EmptyImageProvider, EmptyTextLayoutProvider};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{BlendMode, Fill, Paint as PaintData};
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;

    let mut store = ProgramStore::default();
    store
        .register(
            1,
            ProgramDef {
                role: Role::Fill,
                source: "half4 main(float2 p) { return half4(1, 0, 0, 1); }".into(),
                inputs: Vec::new(),
                pass: None,
                bleed: 0.0,
            },
        )
        .expect("the red program compiles");
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        kind: Kind::Rect,
        x: w * 0.2,
        y: h * 0.2,
        w: w * 0.6,
        h: h * 0.6,
        corner_radius: [w * 0.15; 4],
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: PaintData::Program {
                wire_id: 1,
                knobs: Vec::new(),
            },
        }],
        ..Shape::default()
    });
    let programs = LivePrograms::new(&mut store, ProgramFrame::default());
    paint_export_roots(
        canvas,
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &programs,
        &[1],
        &skia_safe::Matrix::new_identity(),
        1.0,
        skia_safe::Color::WHITE,
    );
}

/// C.6: the backgroundBlur (frosted glass) golden. The whole scene (a SHARP
/// two-color backdrop (left half deep blue, right half orange) plus a single
/// translucent frosted panel straddling the seam) goes through the ordinary
/// paint walk, because backgroundBlur IS an ordinary in-tile effect: the walk
/// reaches the panel after the two halves are already on the surface, so the
/// frost simply blurs what is beneath it. EXPECT: inside the rounded panel the
/// two colors bleed into each other across the seam, while the seam OUTSIDE the
/// panel stays a hard edge. GPU-agnostic (any Skia canvas), so the same
/// reference runs on Metal + raster.
pub fn draw_background_blur(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use crate::render::instances::EmptyInstanceProvider;
    use crate::render::paint::paint_export_roots;
    use crate::render::{EmptyImageProvider, EmptyTextLayoutProvider};
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::{BlendMode, Effect, EffectKind, Fill, Paint as PaintData};
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;

    let seam = w * 0.5;

    fn solid(id: u32, x: f32, y: f32, w: f32, h: f32, rgba: u32) -> Shape {
        Shape {
            id,
            parent: 0,
            kind: Kind::Rect,
            x,
            y,
            w,
            h,
            fills: vec![Fill {
                visible: true,
                blend_mode: BlendMode::Normal,
                opacity: 1.0,
                paint: PaintData::Solid { rgba },
            }],
            ..Shape::default()
        }
    }

    let mut pool = ShapesPool::new();
    // The composited backdrop the panel reads, as real scene content.
    pool.upsert(solid(1, 0.0, 0.0, seam, h, 0x1E3CC8FF));
    pool.upsert(solid(2, seam, 0.0, w - seam, h, 0xE68C1EFF));

    // A translucent rounded panel straddling the seam, with a backgroundBlur.
    let mut panel = solid(3, w * 0.2, h * 0.25, w * 0.6, h * 0.5, 0xFFFFFFFF);
    panel.corner_radius = [w * 0.06; 4];
    panel.fills[0].opacity = 0.35; // translucent: required for the frost to show
    panel.effects = vec![Effect {
        program: None,
        kind: EffectKind::BackgroundBlur,
        blend_mode: BlendMode::Normal,
        visible: true,
        rgba: 0,
        offset: (0.0, 0.0),
        radius: w * 0.08, // a healthy blur radius relative to the panel
        spread: 0.0,
    }];
    pool.upsert(panel);

    paint_export_roots(
        canvas,
        &pool,
        &Modifiers::new(),
        &EmptyImageProvider,
        &EmptyInstanceProvider,
        &EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        &[1, 2, 3],
        &skia_safe::Matrix::new_identity(),
        1.0,
        skia_safe::Color::TRANSPARENT,
    );
}

/// Configure an explicit neutral background for tests that drive `RenderState`
/// directly instead of going through a TypeScript host.
pub fn configure_test_background(state: &mut crate::render::RenderState) {
    state.set_background(0xF6F7F8, 0xE0E0E0, 1);
}

/// Wait until the image decodes and resamples the last frames queued have
/// finished, so the next `render` finds them ready. Preparation runs off the
/// render thread on native; a test that asserts what a frame shows once its
/// images are prepared calls this between frames instead of rendering until a
/// worker happens to finish. Panics after five seconds.
pub fn await_image_preparation(state: &mut crate::render::RenderState) {
    assert!(
        state.wait_for_image_preparation(std::time::Duration::from_secs(5)),
        "image preparation did not finish"
    );
}

/// Hand this thread's image preparations to a stand-in for the web worker
/// (`on`), as the web host does, or back to the native pool.
pub fn hand_image_preparation_to_a_worker(on: bool) {
    crate::render::engine::raster_prep::remote::enable(on);
}

/// Play the web host for one round: post every job handed over since the last
/// call to the stand-in worker, its bytes first when the worker lacks them, and
/// hand each answer back. Answers how many jobs ran.
pub fn run_handed_over_image_preparation() -> usize {
    use crate::render::engine::raster_prep::remote;
    let jobs = remote::take_jobs();
    for record in jobs.chunks_exact(remote::JOB_WORDS) {
        let serial = u64::from(record[2]) | (u64::from(record[3]) << 32);
        if !remote::service_has(serial) {
            let pointer = (u64::from(record[14]) << 32 | u64::from(record[4])) as usize;
            // SAFETY: the record's registration, and so its bytes, is held
            // until its ticket completes, below.
            let bytes =
                unsafe { std::slice::from_raw_parts(pointer as *const u8, record[5] as usize) };
            remote::service_put(serial, bytes.to_vec());
        }
        let answer = remote::service_run(record);
        remote::complete(record[0], answer.as_deref().map(skia_safe::Data::new_copy));
    }
    for pair in remote::take_retired().chunks_exact(2) {
        remote::service_forget(u64::from(pair[0]) | (u64::from(pair[1]) << 32));
    }
    jobs.len() / remote::JOB_WORDS
}

/// Assert two PNG byte buffers are visually close: decode both to RGBA8888 and
/// compare channel-by-channel, failing if more than `max_frac` of all RGBA
/// channels differ by more than `tol` (absolute, 0..=255). Channel granularity
/// (not whole-pixel) is the simpler budget for GPU rasterization that isn't
/// bit-exact across drivers; note it is mildly LOOSER per-pixel than a
/// whole-pixel count (each bad channel counts against a 4× denominator).
pub fn decode_png_rgba(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode png");
    let width = image.width();
    let height = image.height();
    let info = skia_safe::ImageInfo::new(
        (width, height),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let row_bytes = (width * 4) as usize;
    let mut rgba = vec![0u8; row_bytes * height as usize];
    assert!(
        image.read_pixels(
            &info,
            &mut rgba,
            row_bytes,
            (0, 0),
            skia_safe::image::CachingHint::Allow
        ),
        "read_pixels"
    );
    (width as u32, height as u32, rgba)
}

pub fn assert_image_close(actual_png: &[u8], expected_png: &[u8], tol: u8, max_frac: f64) {
    let (aw, ah, a) = decode_png_rgba(actual_png);
    let (ew, eh, e) = decode_png_rgba(expected_png);
    assert_eq!((aw, ah), (ew, eh), "image dimensions differ");
    let mut diff = 0usize;
    for (x, y) in a.iter().zip(e.iter()) {
        if x.abs_diff(*y) > tol {
            diff += 1;
        }
    }
    let frac = diff as f64 / a.len() as f64;
    assert!(
        frac <= max_frac,
        "images differ: {:.4} of channels exceed tol {} (max {:.4})",
        frac,
        tol,
        max_frac
    );
}

/// P4 gradient-transform goldens: draw a red→blue linear gradient with a
/// non-identity 2×3 `transform`, exercising the production `skia_paint` shader
/// path (`transform: Some(...)`). `draw_gradient_rotated` applies a 45° rotation
/// (the ramp runs along the MAIN diagonal: red top-left, blue bottom-right);
/// `draw_gradient_sheared` applies a shear (`t = nx + 0.5·ny`, so the iso-lines
/// slant: a look the axis-aligned `angle` alone can't produce). Both fill the
/// whole canvas, so a visual diff immediately shows the axis moved. The matrices
/// mirror the `render::paints` unit tests exactly, tying the golden to pinned
/// math.
fn draw_gradient_with_transform(canvas: &skia_safe::Canvas, w: f32, h: f32, transform: [f32; 6]) {
    use crate::render::paints::skia_paint;
    use crate::scene::paint_data::{GradientStop, Paint as PaintData};
    use skia_safe::{Color, Rect};

    canvas.clear(Color::WHITE);
    let data = PaintData::Linear {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: 0xFF0000FF,
            }, // red
            GradientStop {
                position: 1.0,
                rgba: 0x0000FFFF,
            }, // blue
        ],
        angle: 0.0, // base is left→right; the transform re-orients it
        transform: Some(transform),
    };
    let paint = skia_paint(&data, 1.0, w, h, false, true);
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w, h), &paint);
}

/// 45° rotation → the red/blue axis runs along the main diagonal.
pub fn draw_gradient_rotated(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    draw_gradient_with_transform(canvas, w, h, [0.5, 0.5, 0.0, -0.5, 0.5, 0.0]);
}

/// Shear → the iso-lines slant (`t = nx + 0.5·ny`).
pub fn draw_gradient_sheared(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    draw_gradient_with_transform(canvas, w, h, [1.0, 0.5, 0.0, 0.0, 1.0, 0.0]);
}

/// Radial gradient: an off-centre, ANISOTROPIC ellipse (rx ≠ ry).
///
/// The `CandidateCapabilityProfileV1` declares radial gradients, and §27 requires a
/// committed parity fixture for each declared capability; the other gradient goldens
/// only exercise `PaintData::Linear`. Off-centre and non-uniform radii are what
/// separate a real radial from a centred circle: they pin the centre mapping AND the
/// per-axis radius scaling, so a shader that silently isotropises would fail here.
pub fn draw_gradient_radial(canvas: &skia_safe::Canvas, w: f32, h: f32) {
    use crate::render::paints::skia_paint;
    use crate::scene::paint_data::{GradientStop, Paint as PaintData};
    use skia_safe::{Color, Rect};

    canvas.clear(Color::WHITE);
    let data = PaintData::Radial {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: 0xFFFF00FF,
            }, // yellow core
            GradientStop {
                position: 0.55,
                rgba: 0xFF0000FF,
            }, // red mid-stop
            GradientStop {
                position: 1.0,
                rgba: 0x0000FFFF,
            }, // blue rim
        ],
        center: (0.35, 0.45),
        radius: (0.6, 0.35),
        transform: None,
    };
    let paint = skia_paint(&data, 1.0, w, h, false, true);
    canvas.draw_rect(Rect::from_xywh(0.0, 0.0, w, h), &paint);
}
