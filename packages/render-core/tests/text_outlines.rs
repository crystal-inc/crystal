//! Text outlines draw the picture `paint_text` draws: every glyph, list marker
//! and decoration lands where paint puts it, so a vector export built from them
//! looks like the canvas without the reader having the fonts.

use render_core::render::text::{layout_text, layout_width, paint_text, text_outlines};
use render_core::scene::paint_data::{
    AutoResize, BlendMode, Fill, LineHeightUnit, ListStyle, Paint as FillPaint, TextAlign,
    TextCase, TextDecoration,
};
use render_core::text::doc::{TextData, TextParagraph, TextSpan};
use render_core::text::fonts::{FontFlags, FontStore};
use skia_safe::{surfaces, AlphaType, Color, ColorType, ImageInfo, Paint};

const LOBSTER: &[u8] =
    include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf");
const INTER: &str = "inter-400-normal";
const LOBSTER_ALIAS: &str = "lobster-400-normal";
const PAD: i32 = 40;

fn fonts() -> FontStore {
    let mut store = FontStore::with_bundled();
    assert!(store.register(LOBSTER, LOBSTER_ALIAS, FontFlags::default()));
    store
}

fn span(text: &str, alias: &str) -> TextSpan {
    TextSpan {
        font_id: 0,
        font_alias: alias.to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: 48.0,
        font_weight: 400,
        fills: vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: FillPaint::Solid { rgba: 0x000000FF },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: Default::default(),
        line_height: 0.0,
        line_height_unit: LineHeightUnit::Auto,
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::None,
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    }
}

fn text(paragraphs: Vec<(ListStyle, Vec<TextSpan>)>) -> TextData {
    TextData {
        auto_resize: AutoResize::AutoBoth,
        paragraphs: paragraphs
            .into_iter()
            .map(|(list_style, spans)| TextParagraph {
                align: TextAlign::Left,
                list_style,
                paragraph_spacing: 0.0,
                paragraph_indent: 0.0,
                list_level: 0,
                wrap_strategy: Default::default(),
                spans,
            })
            .collect(),
        ..Default::default()
    }
}

fn decorated(text: &str, decoration: TextDecoration, style: u8, offset: f32) -> TextSpan {
    TextSpan {
        decoration,
        decoration_style: style,
        decoration_offset: offset,
        ..span(text, INTER)
    }
}

/// Raster `draw` onto white, `w × h` plus padding, as one luminance byte per pixel.
fn raster(w: i32, h: i32, draw: impl FnOnce(&skia_safe::Canvas)) -> Vec<u8> {
    let (w, h) = (w + PAD * 2, h + PAD * 2);
    let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster surface");
    surface.canvas().clear(Color::WHITE);
    draw(surface.canvas());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut pixels = vec![0u8; (w * h * 4) as usize];
    assert!(surface.read_pixels(&info, &mut pixels, (w * 4) as usize, (0, 0)));
    pixels.chunks(4).map(|p| p[0]).collect()
}

#[test]
fn outlines_draw_what_paint_draws() {
    let fonts = fonts();
    let corpus = [
        (
            "two lines",
            text(vec![
                (ListStyle::None, vec![span("Hamburgefonstiv", INTER)]),
                (ListStyle::None, vec![span("Żółć 0123", INTER)]),
            ]),
        ),
        (
            "mixed families",
            text(vec![(
                ListStyle::None,
                vec![span("Inter ", INTER), span("Lobster", LOBSTER_ALIAS)],
            )]),
        ),
        (
            "underline + strike",
            text(vec![(
                ListStyle::None,
                vec![
                    decorated("under", TextDecoration::Underline, 0, 0.0),
                    decorated(" struck", TextDecoration::Strike, 0, 0.0),
                ],
            )]),
        ),
        (
            "weight, italic, spacing, case, line height",
            text(vec![
                (
                    ListStyle::None,
                    vec![
                        TextSpan {
                            font_weight: 700,
                            ..span("Bold ", INTER)
                        },
                        TextSpan {
                            italic: true,
                            ..span("Italic ", INTER)
                        },
                        TextSpan {
                            font_weight: 700,
                            italic: true,
                            ..span("Both", INTER)
                        },
                    ],
                ),
                (
                    ListStyle::None,
                    vec![
                        TextSpan {
                            letter_spacing: 8.0,
                            ..span("Spaced ", INTER)
                        },
                        TextSpan {
                            text_case: TextCase::Upper,
                            ..span("upper", INTER)
                        },
                    ],
                ),
                (
                    ListStyle::None,
                    vec![TextSpan {
                        line_height: 90.0,
                        line_height_unit: LineHeightUnit::Px,
                        ..span("Tall line", INTER)
                    }],
                ),
            ]),
        ),
        (
            "styled underlines",
            text(vec![(
                ListStyle::None,
                vec![
                    decorated("wavy ", TextDecoration::Underline, 1, 0.0),
                    decorated("dotted ", TextDecoration::Underline, 2, 0.0),
                    decorated("dashed", TextDecoration::Underline, 3, 0.0),
                ],
            )]),
        ),
        (
            "offset underline",
            text(vec![(
                ListStyle::None,
                vec![decorated("offset", TextDecoration::Underline, 0, 6.0)],
            )]),
        ),
        (
            "bullets",
            text(vec![
                (ListStyle::Dot, vec![span("first", INTER)]),
                (ListStyle::Decimal, vec![span("second", INTER)]),
            ]),
        ),
    ];

    for (name, data) in corpus {
        let mut cached = layout_text(
            &fonts,
            &data,
            layout_width(data.auto_resize, 0.0),
            f32::MAX,
            1,
            None,
        );
        let (w, h) = (
            cached.content_width.ceil() as i32 + 40,
            cached.total_height.ceil() as i32,
        );
        let painted = raster(w, h, |canvas| {
            paint_text(canvas, &cached, PAD as f32, PAD as f32, 0.0, 1.0)
        });
        let outlines = text_outlines(&mut cached, &data, 0.0);
        let mut black = Paint::default();
        black.set_anti_alias(true);
        black.set_color(Color::BLACK);
        let outlined = raster(w, h, |canvas| {
            canvas.translate((PAD as f32, PAD as f32));
            for outline in &outlines {
                canvas.draw_path(&outline.path, &black);
            }
        });

        // The rasteriser snaps each baseline to a whole pixel; outlines keep the
        // exact one. So ink counts as agreeing when the other image has ink
        // within one pixel of it.
        let stride = (w + PAD * 2) as usize;
        let near = |img: &[u8], i: usize| {
            let (x, y) = (i % stride, i / stride);
            (y.saturating_sub(1)..=y + 1).any(|yy| {
                (x.saturating_sub(1)..=x + 1)
                    .any(|xx| img.get(yy * stride + xx).is_some_and(|v| *v < 128))
            })
        };
        let ink = painted.iter().filter(|v| **v < 128).count();
        let missing = (0..painted.len())
            .filter(|&i| painted[i] < 128 && !near(&outlined, i))
            .count();
        let extra = (0..outlined.len())
            .filter(|&i| outlined[i] < 128 && !near(&painted, i))
            .count();
        assert!(ink > 100, "{name}: paint drew no ink");
        assert!(
            missing + extra < ink / 100,
            "{name}: {missing} painted pixels have no outline and {extra} outline pixels no paint (of {ink})",
        );
    }
}

/// Skia shapes spans that differ only in paint as one run; each span's glyphs
/// still belong to that span, so each is filled with its own paint.
#[test]
fn each_span_owns_its_glyphs_within_one_shaped_run() {
    let fonts = fonts();
    let red = TextSpan {
        fills: vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: FillPaint::Solid { rgba: 0xFF0000FF },
        }],
        ..span("red", INTER)
    };
    let data = text(vec![(ListStyle::None, vec![span("black ", INTER), red])]);
    let mut cached = layout_text(
        &fonts,
        &data,
        layout_width(data.auto_resize, 0.0),
        f32::MAX,
        1,
        None,
    );
    let outlines = text_outlines(&mut cached, &data, 0.0);
    let spans: Vec<u32> = outlines.iter().map(|outline| outline.span).collect();
    assert_eq!(spans, vec![0, 1]);
    let black = outlines[0].path.bounds();
    let red = outlines[1].path.bounds();
    assert!(
        black.right() <= red.left(),
        "{black:?} should end before {red:?}"
    );
}
