//! Bounded, deterministic scenes for accepted export lifecycle tests.
//! These are functional fixtures, not substitutes for generated benchmark scenes.
use crate::delta::generated_layout_v2::*;

pub const FONT_ID: u32 = 1;
pub const ROOT_COUNT: u32 = 896;
pub const TEXT_COUNT: u32 = 128;
pub const FONT_BYTES: &[u8] = include_bytes!("../text/text_fonts/Inter-Regular.ttf");

#[derive(Clone, Copy)]
pub enum Flavor {
    Amber,
    Blue,
    Offset,
}

/// All roots fit the functional tests' 960×600, 0.25-scale export region.
/// More than 256 nodes, 64 unique text IDs and 16 roots cross every export unit.
/// Short unstyled paragraphs keep conservative text admission below 32 MiB,
/// including the current duplicate Base occurrence charge.
pub fn scene(flavor: Flavor) -> Vec<u8> {
    let (label, color, offset): (&str, u32, f32) = match flavor {
        Flavor::Amber => ("Amber", 0xc77925ff, 0.0),
        Flavor::Blue => ("Blue", 0x256bc7ff, 0.0),
        Flavor::Offset => ("Offset", 0x388747ff, 13.0),
    };
    let mut out = Vec::new();
    out.extend_from_slice(&DELTA_MAGIC_BYTES);
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&ROOT_COUNT.to_le_bytes());
    out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for index in 0..ROOT_COUNT {
        let text = index % 7 == 0;
        let section = if text {
            text_section(&format!(
                "{label} {index:03}: a bounded export preserves every glyph."
            ))
        } else {
            let mut fill = vec![1, 0, 1, BLEND_NORMAL, 0, 0];
            fill.extend_from_slice(&1.0f32.to_le_bytes());
            fill.push(PAINT_SOLID);
            fill.extend_from_slice(&color.to_le_bytes());
            fill
        };
        let mut core = vec![0; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&(index + 1).to_le_bytes());
        core[OFFSET_KIND] = if text { KIND_TEXT } else { KIND_RECT };
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        for (at, value) in [
            (OFFSET_X, (index % 32) as f32 * 52.0 + offset),
            (OFFSET_Y, (index / 32) as f32 * 42.0),
            (OFFSET_W, 48.0),
            (OFFSET_H, 38.0),
            (OFFSET_OPACITY, 1.0),
        ] {
            core[at..at + 4].copy_from_slice(&value.to_le_bytes());
        }
        let mask = if text {
            SECTION_BIT_TEXT
        } else {
            SECTION_BIT_FILLS
        };
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
        out.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
        out.extend_from_slice(&((core.len() + section.len()) as u32).to_le_bytes());
        out.extend_from_slice(&core);
        out.extend_from_slice(&section);
    }
    out
}

fn text_section(text: &str) -> Vec<u8> {
    let mut out = vec![
        AUTO_RESIZE_FIXED,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // one paragraph
    out.extend_from_slice(&[0; 2]);
    out.extend_from_slice(&1u16.to_le_bytes()); // one span
    out.extend_from_slice(&[TEXT_ALIGN_LEFT, LIST_STYLE_NONE]);
    out.extend_from_slice(&[0; 12]); // spacing, indent, level, padding
    let mut span = vec![0; 52];
    span[0..4].copy_from_slice(&FONT_ID.to_le_bytes());
    span[8..12].copy_from_slice(&(text.len() as u32).to_le_bytes());
    span[12..16].copy_from_slice(&12f32.to_le_bytes());
    span[16..20].copy_from_slice(&400i32.to_le_bytes());
    let mut fills = vec![1, 0, 1, BLEND_NORMAL, 0, 0];
    fills.extend_from_slice(&1.0f32.to_le_bytes());
    fills.push(PAINT_SOLID);
    fills.extend_from_slice(&0x101010ffu32.to_le_bytes());
    span[20..24].copy_from_slice(&(fills.len() as u32).to_le_bytes());
    out.extend_from_slice(&span);
    out.extend_from_slice(&fills);
    out.extend_from_slice(text.as_bytes());
    out
}
