//! Fill foregrounds share the shape paint/image owners. Complex paints retain
//! parallel SkParagraphs beside canonical layout, just like the stroke pass.
//! Preparation is pre-pass only; tile paint replays these already shaped handles.
use super::{fractional::FractionalParagraph, CachedText};
use crate::render::{
    images::{draw_image, ImageDraw, ImageProvider},
    paints::{apply_user_blend, skia_paint},
};
use crate::scene::{
    modifiers::EffectiveLocal,
    paint_data::{Fill, Paint as PaintData},
};
use crate::text::{
    doc::{TextData, TextSpan},
    fonts::FontStore,
};
use skia_safe::{
    textlayout::{Paragraph, TextStyle},
    Paint, Picture, PictureRecorder, Rect, TileMode,
};

pub(super) fn paragraph_has_complex_fills(paragraph: &crate::text::doc::TextParagraph) -> bool {
    paragraph.spans.iter().any(|span| {
        span.fills.len() > 1
            || span
                .fills
                .iter()
                .any(|fill| !matches!(fill.paint, PaintData::Solid { .. }))
    })
}

pub(super) struct FillParagraph {
    pub paragraph: Paragraph,
    pub fractional: Option<FractionalParagraph>,
}
pub(super) struct FillDecoration {
    pub mask: Picture,
    pub paints: Vec<(crate::scene::paint_data::BlendMode, Paint)>,
}
/// What a fill's prepared paint depends on for one image: Skia's unique image
/// id, whether it is mipmapped, and its native width and height.
type ImageIdentity = (u32, bool, u32, u32);

#[derive(PartialEq)]
pub(super) struct FillPaintKey {
    width: u32,
    height: u32,
    images: Vec<(u32, Option<ImageIdentity>)>,
}

fn image_identity(images: &dyn ImageProvider, id: u32) -> Option<ImageIdentity> {
    images
        .image(id)
        .map(|(image, mipmapped, native)| (image.unique_id(), mipmapped, native.0, native.1))
}

/// Decoration inheritance is a display sample of the visible topmost solid.
/// No authored colour fallback exists: absent Fill paints transparent glyphs.
pub(super) fn decoration_rgba(fills: &[Fill]) -> u32 {
    fills
        .iter()
        .rev()
        .find_map(|fill| {
            if !fill.visible {
                return None;
            }
            match fill.paint {
                PaintData::Solid { rgba } => Some(
                    (rgba & 0xffffff00)
                        | (((rgba & 255) as f32 * fill.opacity.clamp(0., 1.)).round() as u32),
                ),
                _ => None,
            }
        })
        .unwrap_or(0)
}

pub(super) fn solid_foreground(fills: &[Fill]) -> Paint {
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(crate::render::paints::rgba_color(decoration_rgba(fills)));
    if let Some(fill) = fills.first() {
        if fill.visible
            && !matches!(
                fill.paint,
                PaintData::Solid { .. } | PaintData::Image { .. }
            )
        {
            // Preserve canonical run boundaries for readbacks/PDF even before
            // node-local paint preparation knows the final layout origin.
            paint = skia_paint(&fill.paint, fill.opacity, 1., 1., false, true);
        }
        apply_user_blend(&mut paint, fill.blend_mode);
    }
    paint
}

fn foreground(fill: Option<&Fill>, images: &dyn ImageProvider, w: f32, h: f32) -> Paint {
    let Some(fill) = fill.filter(|fill| fill.visible) else {
        return solid_foreground(&[]);
    };
    let mut paint = match &fill.paint {
        PaintData::Image { image } => {
            let eff = EffectiveLocal {
                x: 0.,
                y: 0.,
                w,
                h,
                rotation: 0.,
                skew: 0.,
                flip_horizontal: false,
                corner_radius: [0.; 4],
            };
            let mut recorder = PictureRecorder::new();
            let canvas = recorder.begin_recording(Rect::from_wh(w.max(1.), h.max(1.)), false);
            draw_image(
                canvas,
                ImageDraw {
                    detail: None,
                    eff: &eff,
                    image: images.image(image.asset_id),
                    image_ref: image,
                    smoothing: 0.,
                    opacity: fill.opacity,
                },
            );
            let picture = recorder
                .finish_recording_as_picture(None)
                .expect("image paint picture");
            let mut paint = Paint::default();
            paint.set_anti_alias(true);
            paint.set_shader(picture.to_shader(
                (TileMode::Decal, TileMode::Decal),
                skia_safe::FilterMode::Linear,
                None,
                None,
            ));
            paint
        }
        // A program paints a node-local box, which a glyph run does not have:
        // a program fill on text draws nothing (the paint walk reports it).
        PaintData::Program { .. } => {
            let mut paint = Paint::default();
            paint.set_color(skia_safe::Color::TRANSPARENT);
            paint
        }
        _ => skia_paint(&fill.paint, fill.opacity, w, h, false, true),
    };
    apply_user_blend(&mut paint, fill.blend_mode);
    paint
}

/// Record only Skia's own underline/strike geometry. Transparent foregrounds
/// retain shaping, ligatures and skip-ink but contribute no glyph pixels.
fn prepare_decorations(
    fonts: &FontStore,
    text: &TextData,
    cached: &mut CachedText,
    images: &dyn ImageProvider,
    width: f32,
    height: f32,
) {
    use crate::scene::paint_data::TextDecoration as Deco;
    let extent = super::text_paint_extent(Some(text), width, height, Some(cached));
    let bounds = Rect::new(extent[0], extent[1], extent[2], extent[3]);
    let mut decorations = Vec::new();
    let truncated = matches!(
        text.truncation,
        crate::scene::paint_data::TextTruncation::Ending
    );
    for (slot, canonical) in cached.paragraphs.iter().enumerate() {
        let source = &text.paragraphs[slot];
        if !paragraph_has_complex_fills(source) {
            continue;
        }
        for selected in &source.spans {
            let native_decoration =
                matches!(selected.decoration, Deco::Strike | Deco::UnderlineStrike)
                    || (selected.decoration == Deco::Underline && selected.decoration_offset == 0.);
            if selected.decoration_color != 0 || !native_decoration {
                continue;
            }
            let transform = |base: &TextStyle, span: &TextSpan| {
                let mut style = base.clone();
                style.set_foreground_paint(&solid_foreground(&[]));
                if std::ptr::eq(span, selected) {
                    style.set_decoration_color(skia_safe::Color::WHITE);
                } else {
                    style.set_decoration_type(skia_safe::textlayout::TextDecoration::NO_DECORATION);
                }
                style
            };
            let paragraph = super::style::build_paint_paragraph(
                fonts, source, canonical, truncated, &transform,
            );
            let mut recorder = PictureRecorder::new();
            paragraph.paint(
                recorder.begin_recording(bounds, false),
                (cached.x_origins[slot], cached.block_offsets[slot]),
            );
            let mask = recorder
                .finish_recording_as_picture(None)
                .expect("native decoration mask");
            let paints = selected
                .fills
                .iter()
                .filter(|fill| fill.visible)
                .map(|fill| {
                    (
                        fill.blend_mode,
                        foreground(Some(fill), images, width, height),
                    )
                })
                .collect();
            decorations.push(FillDecoration { mask, paints });
        }
    }
    for overlay in &mut cached.decoration_overlays {
        if let Some(span) = overlay.inherited_span {
            let fills = &text.paragraphs[overlay.paragraph].spans[span].fills;
            overlay.fill_paints = Some(
                fills
                    .iter()
                    .filter(|fill| fill.visible)
                    .map(|fill| foreground(Some(fill), images, width, height))
                    .collect(),
            );
        }
    }
    cached.fill_decorations = decorations;
}

/// Revision-owned classification and exact resource identities allow callers
/// to check readiness without reconstructing an occurrence's authored payload.
pub fn text_paints_need_refresh(
    cached: &CachedText,
    images: &dyn ImageProvider,
    width: f32,
    height: f32,
) -> bool {
    if cached.fill_paint_simple {
        return false;
    }
    !cached.fill_paint_key.as_ref().is_some_and(|key| {
        key.width == width.to_bits()
            && key.height == height.to_bits()
            && key
                .images
                .iter()
                .all(|(id, previous)| image_identity(images, *id) == *previous)
    })
}

pub fn text_paints_ready(cached: &CachedText) -> bool {
    cached.fill_paint_simple || cached.fill_paint_key.is_some()
}

/// Release resource-owning paint variants before text retention or asset
/// eviction. Canonical shaping, measurement and editor readback stay valid.
pub fn release_text_paints(cached: &mut CachedText) {
    if cached.fill_paint_simple {
        return;
    }
    cached.fill_layers.clear();
    cached.fill_decorations.clear();
    cached.fill_prefixes.clear();
    cached.fill_paint_key = None;
    for overlay in &mut cached.decoration_overlays {
        overlay.fill_paints = None;
    }
}

pub fn release_text_paints_for_image(cached: &mut CachedText, asset_id: u32) -> bool {
    let affected = cached
        .fill_paint_key
        .as_ref()
        .is_some_and(|key| key.images.iter().any(|(id, _)| *id == asset_id));
    if affected {
        release_text_paints(cached);
    }
    affected
}

/// Refresh paint handles only when box or referenced image readiness changes.
/// Canonical shaping/readback remains untouched. No caller may invoke from paint.
pub fn prepare_text_paints(
    fonts: &FontStore,
    text: &TextData,
    cached: &mut CachedText,
    images: &dyn ImageProvider,
    width: f32,
    height: f32,
) -> bool {
    if !text_paints_need_refresh(cached, images, width, height) {
        return false;
    }
    let complex = text.paragraphs.iter().any(paragraph_has_complex_fills);
    if !complex {
        cached.fill_paint_simple = true;
        return false;
    }
    let mut dependencies: Vec<_> = text
        .paragraphs
        .iter()
        .flat_map(|p| &p.spans)
        .flat_map(|s| &s.fills)
        .filter_map(|fill| match &fill.paint {
            PaintData::Image { image } if fill.visible => {
                Some((image.asset_id, image_identity(images, image.asset_id)))
            }
            _ => None,
        })
        .collect();
    dependencies.sort_unstable_by_key(|(id, _)| *id);
    dependencies.dedup_by_key(|(id, _)| *id);
    let key = FillPaintKey {
        width: width.to_bits(),
        height: height.to_bits(),
        images: dependencies,
    };
    let mut layers = Vec::with_capacity(cached.paragraphs.len());
    let mut prefixes = Vec::with_capacity(cached.paragraphs.len());
    for (slot, canonical) in cached.paragraphs.iter().enumerate() {
        let source = &text.paragraphs[slot];
        if !paragraph_has_complex_fills(source) {
            layers.push(Vec::new());
            prefixes.push(Vec::new());
            continue;
        }
        let count = source
            .spans
            .iter()
            .map(|s| s.fills.len())
            .max()
            .unwrap_or(0);
        let mut paragraph_layers = Vec::with_capacity(count);
        let truncated = matches!(
            text.truncation,
            crate::scene::paint_data::TextTruncation::Ending
        );
        for index in 0..count {
            let transform = |base: &TextStyle, span: &TextSpan| {
                let mut style = base.clone();
                style.set_foreground_paint(&foreground(
                    span.fills.get(index),
                    images,
                    width,
                    height,
                ));
                // Explicit colors paint once; inherited decorations use native
                // white geometry masks and the complete Fill list below.
                if index > 0 || span.decoration_color == 0 {
                    style.set_decoration_type(skia_safe::textlayout::TextDecoration::NO_DECORATION);
                }
                style
            };
            let mut paragraph = super::style::build_paint_paragraph(
                fonts, source, canonical, truncated, &transform,
            );
            let fractional = cached.fractional_paragraphs[slot]
                .as_ref()
                .and_then(|precise| {
                    let paint = foreground(source.spans[0].fills.get(index), images, width, height);
                    FractionalParagraph::build(&mut paragraph, precise.lines[0].height, paint)
                });
            paragraph_layers.push(FillParagraph {
                paragraph,
                fractional,
            });
        }
        layers.push(paragraph_layers);
        let mut marker_layers = Vec::new();
        if let (Some(prefix), Some(first)) = (&cached.prefixes[slot], source.spans.first()) {
            for fill in &first.fills {
                let paint = foreground(Some(fill), images, width, height);
                marker_layers.push(super::style::build_list_marker(
                    fonts,
                    &prefix.text,
                    first.font_size * 0.7,
                    &paint,
                ));
            }
        }
        prefixes.push(marker_layers);
    }
    cached.fill_layers = layers;
    cached.fill_prefixes = prefixes;
    prepare_decorations(fonts, text, cached, images, width, height);
    cached.fill_paint_key = Some(key);
    true
}
