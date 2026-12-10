use std::{env, fs, path::Path};

use render_core::{
    render::text::{layout_text, paint_text},
    scene::paint_data::{
        LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
    },
    text::{
        doc::{TextData, TextParagraph, TextSpan},
        fonts::{FontFlags, FontStore},
    },
};
use skia_safe::{surfaces, Color, ColorType, Font, FontMgr, ImageInfo};

const WIDTH: i32 = 640;
const HEIGHT: i32 = 180;
const PROBE: &str = "Crystal 2026";

struct RasterResult {
    png: Vec<u8>,
    ink_pixels: usize,
}

fn probe_text(alias: &str) -> TextData {
    TextData {
        paragraphs: vec![TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![TextSpan {
                font_id: 0,
                font_alias: alias.to_string(),
                pm_start: 0,
                text: PROBE.to_string(),
                font_size: 96.0,
                font_weight: 400,
                fills: vec![render_core::scene::paint_data::Fill {
                    visible: true,
                    opacity: 1.,
                    blend_mode: render_core::scene::paint_data::BlendMode::Normal,
                    paint: render_core::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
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
            }],
        }],
        ..Default::default()
    }
}

fn raster(fonts: &FontStore, alias: &str) -> Result<RasterResult, String> {
    let mut surface = surfaces::raster_n32_premul((WIDTH, HEIGHT))
        .ok_or_else(|| "failed to allocate oracle raster".to_string())?;
    surface.canvas().clear(Color::WHITE);
    let layout = layout_text(
        fonts,
        &probe_text(alias),
        (WIDTH - 24) as f32,
        HEIGHT as f32,
        1,
        None,
    );
    paint_text(surface.canvas(), &layout, 12.0, 12.0, 0.0, 1.0);

    let info = ImageInfo::new(
        (WIDTH, HEIGHT),
        ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        None,
    );
    let mut pixels = vec![0u8; (WIDTH * HEIGHT * 4) as usize];
    if !surface.read_pixels(&info, &mut pixels, (WIDTH * 4) as usize, (0, 0)) {
        return Err("failed to read oracle raster".to_string());
    }
    let ink_pixels = pixels
        .chunks_exact(4)
        .filter(|pixel| pixel[0] < 240 || pixel[1] < 240 || pixel[2] < 240)
        .count();
    if ink_pixels == 0 {
        return Err("oracle raster contains no ink".to_string());
    }
    let png = surface
        .image_snapshot()
        .encode(None, skia_safe::EncodedImageFormat::PNG, None)
        .ok_or_else(|| "failed to encode oracle PNG".to_string())?
        .as_bytes()
        .to_vec();
    Ok(RasterResult { png, ink_pixels })
}

fn target_oracle(bytes: &[u8]) -> Result<(FontStore, Vec<u16>), String> {
    let decoder = FontMgr::new();
    let typeface = decoder
        .new_from_bytes(bytes, None)
        .ok_or_else(|| "font fixture did not decode".to_string())?;
    let font = Font::from_typeface(typeface, 96.0);
    let glyph_ids: Vec<u16> = PROBE
        .chars()
        .filter(|character| !character.is_whitespace())
        .map(|character| font.unichar_to_glyph(character as i32))
        .collect();
    if glyph_ids.contains(&0) {
        return Err("font fixture maps a probe character to .notdef".to_string());
    }
    let mut fonts = FontStore::new();
    if !fonts.register(bytes, "e2e-lobster-400-normal", FontFlags::default()) {
        return Err("font fixture failed independent registration".to_string());
    }
    Ok((fonts, glyph_ids))
}

fn run(font_path: &Path, target_path: &Path, inter_path: &Path) -> Result<String, String> {
    let bytes = fs::read(font_path).map_err(|error| error.to_string())?;
    let (target_fonts, glyph_ids) = target_oracle(&bytes)?;
    let target = raster(&target_fonts, "e2e-lobster-400-normal")?;
    let inter = raster(&FontStore::with_bundled(), "inter-400-normal")?;
    if target.png == inter.png {
        return Err("target oracle is indistinguishable from Inter".to_string());
    }
    fs::write(target_path, &target.png).map_err(|error| error.to_string())?;
    fs::write(inter_path, &inter.png).map_err(|error| error.to_string())?;
    let glyphs = glyph_ids
        .iter()
        .map(u16::to_string)
        .collect::<Vec<_>>()
        .join(",");
    Ok(format!(
        "{{\"probe\":\"{PROBE}\",\"glyphIds\":[{glyphs}],\"targetInkPixels\":{},\"interInkPixels\":{}}}",
        target.ink_pixels, inter.ink_pixels
    ))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() != 4 {
        eprintln!("usage: font_oracle <font.ttf> <target.png> <inter.png>");
        std::process::exit(2);
    }
    match run(
        Path::new(&args[1]),
        Path::new(&args[2]),
        Path::new(&args[3]),
    ) {
        Ok(metadata) => println!("{metadata}"),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_fixture_decodes_covers_every_probe_glyph_and_paints_ink() {
        let bytes =
            include_bytes!("../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf");
        let (fonts, glyphs) = target_oracle(bytes).expect("valid fixture");
        assert!(glyphs.iter().all(|glyph| *glyph > 0));
        assert!(
            raster(&fonts, "e2e-lobster-400-normal")
                .expect("painted fixture")
                .ink_pixels
                > 100
        );
    }

    #[test]
    fn invalid_bytes_cannot_become_a_reference_oracle() {
        assert!(target_oracle(b"not a font").is_err());
    }
}
