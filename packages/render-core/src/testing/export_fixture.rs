//! Bounded, deterministic scenes for accepted export lifecycle tests.
//! These are functional fixtures, not substitutes for generated benchmark scenes.
use super::delta::{bulk_header, core_bytes, solid_fills, solid_text_section, write_upsert};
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
    let mut out = bulk_header(ROOT_COUNT);
    for index in 0..ROOT_COUNT {
        let text = index % 7 == 0;
        let (kind, mask, section) = if text {
            let label = format!("{label} {index:03}: a bounded export preserves every glyph.");
            let section = solid_text_section(label, FONT_ID, 12.0, 0x101010ff, 1);
            (KIND_TEXT, SECTION_BIT_TEXT, section)
        } else {
            (KIND_RECT, SECTION_BIT_FILLS, solid_fills(color))
        };
        let x = (index % 32) as f32 * 52.0 + offset;
        let y = (index / 32) as f32 * 42.0;
        let core = core_bytes(index + 1, 0, kind, x, y, 48.0, 38.0, mask);
        write_upsert(&mut out, &core, &section);
    }
    out
}
