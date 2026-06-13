// GENERATED — edit schema/delta-v2.json
#![allow(dead_code)]

// Magic 'GLZD' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x445a4c47;
pub const DELTA_MAGIC_BYTES: [u8; 4] = [0x47, 0x4c, 0x5a, 0x44];
pub const DELTA_V2_VERSION: u16 = 2;

pub const HEADER_SIZE: usize = 12;
pub const RECORD_TAG_V2_SIZE: usize = 8;
pub const UPSERT_CORE_SIZE: usize = 64;
pub const REMOVE_SIZE: usize = 4;

pub const OP_UPSERT: u8 = 1;
pub const OP_REMOVE: u8 = 2;
pub const OP_REORDER: u8 = 3;

pub const KIND_RECT: u8 = 1;
pub const KIND_FRAME: u8 = 2;
pub const KIND_ELLIPSE: u8 = 3;
pub const KIND_LINE: u8 = 4;
pub const KIND_ARROW: u8 = 5;
pub const KIND_PATH: u8 = 6;
pub const KIND_SLICE: u8 = 7;
pub const KIND_SECTION: u8 = 8;
pub const KIND_IMAGE: u8 = 9;
pub const KIND_TEXT: u8 = 10;
pub const KIND_INSTANCE: u8 = 11;

pub const PAINT_SOLID: u8 = 1;
pub const PAINT_LINEAR: u8 = 2;
pub const PAINT_RADIAL: u8 = 3;
pub const PAINT_ANGULAR: u8 = 4;
pub const PAINT_DIAMOND: u8 = 5;

pub const EFFECT_DROP_SHADOW: u8 = 1;
pub const EFFECT_INNER_SHADOW: u8 = 2;
pub const EFFECT_BLUR: u8 = 3;
pub const EFFECT_BACKGROUND_BLUR: u8 = 4;

pub const BLEND_PASS_THROUGH: u8 = 0;
pub const BLEND_NORMAL: u8 = 1;
pub const BLEND_MULTIPLY: u8 = 2;
pub const BLEND_SCREEN: u8 = 3;
pub const BLEND_OVERLAY: u8 = 4;
pub const BLEND_DARKEN: u8 = 5;
pub const BLEND_LIGHTEN: u8 = 6;
pub const BLEND_COLOR_DODGE: u8 = 7;
pub const BLEND_COLOR_BURN: u8 = 8;
pub const BLEND_HARD_LIGHT: u8 = 9;
pub const BLEND_SOFT_LIGHT: u8 = 10;
pub const BLEND_DIFFERENCE: u8 = 11;
pub const BLEND_EXCLUSION: u8 = 12;
pub const BLEND_HUE: u8 = 13;
pub const BLEND_SATURATION: u8 = 14;
pub const BLEND_COLOR: u8 = 15;
pub const BLEND_LUMINOSITY: u8 = 16;

// UPSERT v2 sectionMask bits — which variable sections follow the CORE block.
pub const SECTION_BIT_FILLS: u16 = 1;
pub const SECTION_BIT_STROKES: u16 = 2;
pub const SECTION_BIT_EFFECTS: u16 = 4;
pub const SECTION_BIT_POINTS: u16 = 8;
pub const SECTION_BIT_PATH: u16 = 16;
pub const SECTION_BIT_IMAGE: u16 = 32;

// Section sub-enums (stroke alignment, arrowheads, path vertex types, fill
// rules, image fits) — shared with the TS writer through this one schema.
pub const STROKE_POSITION_CENTER: u8 = 0;
pub const STROKE_POSITION_INSIDE: u8 = 1;
pub const STROKE_POSITION_OUTSIDE: u8 = 2;

pub const ARROWHEAD_NONE: u8 = 0;
pub const ARROWHEAD_ARROW: u8 = 1;
pub const ARROWHEAD_CIRCLE: u8 = 2;

pub const VERTEX_STRAIGHT: u8 = 0;
pub const VERTEX_MIRRORED: u8 = 1;
pub const VERTEX_ASYMMETRIC: u8 = 2;
pub const VERTEX_DISCONNECTED: u8 = 3;

pub const FILL_RULE_NONZERO: u8 = 0;
pub const FILL_RULE_EVENODD: u8 = 1;

pub const IMAGE_FIT_FILL: u8 = 0;
pub const IMAGE_FIT_CONTAIN: u8 = 1;
pub const IMAGE_FIT_COVER: u8 = 2;

// PATH vertex handleFlags bits (handleIn / handleOut present).
pub const HANDLE_FLAG_IN: u8 = 1;
pub const HANDLE_FLAG_OUT: u8 = 2;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
pub const HEADER_FLAG_BULK: u16 = 0x01;
pub const CORE_FLAG_VISIBLE: u8 = 0x01;
pub const CORE_FLAG_CLIP_CONTENT: u8 = 0x02;
pub const CORE_FLAG_FLIP_HORIZONTAL: u8 = 0x04;

// Offsets relative to the start of the UPSERT CORE block (after the 8 B tag).
pub const OFFSET_ID: usize = 0;
pub const OFFSET_PARENT: usize = 4;
pub const OFFSET_KIND: usize = 8;
pub const OFFSET_FLAGS: usize = 9;
pub const OFFSET_BLENDMODE: usize = 10;
pub const OFFSET__PAD: usize = 11;
pub const OFFSET_X: usize = 12;
pub const OFFSET_Y: usize = 16;
pub const OFFSET_W: usize = 20;
pub const OFFSET_H: usize = 24;
pub const OFFSET_ROTATION: usize = 28;
pub const OFFSET_OPACITY: usize = 32;
pub const OFFSET_CORNERRADIUS: usize = 36;
pub const OFFSET_CORNERSMOOTHING: usize = 52;
pub const OFFSET_SECTIONMASK: usize = 56;
pub const OFFSET__PAD2: usize = 58;
pub const OFFSET__RESERVED: usize = 60;

// View constants shared with the TS shell (zoom ladder + LOD thresholds).
pub const ZOOM_LADDER: [f32; 7] = [0.1, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0];
pub const LOD_SHADOWS: f32 = 0.25;
pub const LOD_SOLID_FILLS: f32 = 0.35;
pub const LOD_HIDE_TEXT: f32 = 0.12;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants_v2() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_V2_VERSION, 2);
        assert_eq!(HEADER_SIZE, 12);
        assert_eq!(RECORD_TAG_V2_SIZE, 8);
        assert_eq!(UPSERT_CORE_SIZE, 64);
        assert_eq!(REMOVE_SIZE, 4);
        assert_eq!(OFFSET_ID, 0);
        assert_eq!(OFFSET_KIND, 8);
        assert_eq!(OFFSET_BLENDMODE, 10);
        assert_eq!(OFFSET_X, 12);
        assert_eq!(OFFSET_CORNERRADIUS, 36);
        assert_eq!(OFFSET_CORNERSMOOTHING, 52);
        assert_eq!(OFFSET_SECTIONMASK, 56);
        assert_eq!(OP_UPSERT, 1);
        assert_eq!(OP_REMOVE, 2);
        assert_eq!(OP_REORDER, 3);
        assert_eq!(KIND_SECTION, 8);
        assert_eq!(KIND_TEXT, 10);
        assert_eq!(KIND_INSTANCE, 11);
        assert_eq!(PAINT_DIAMOND, 5);
        assert_eq!(EFFECT_BACKGROUND_BLUR, 4);
        assert_eq!(BLEND_PASS_THROUGH, 0);
        assert_eq!(BLEND_NORMAL, 1);
        assert_eq!(BLEND_MULTIPLY, 2);
        assert_eq!(BLEND_LUMINOSITY, 16);
        assert_eq!(SECTION_BIT_FILLS, 1);
        assert_eq!(SECTION_BIT_IMAGE, 32);
        assert_eq!(STROKE_POSITION_CENTER, 0);
        assert_eq!(STROKE_POSITION_INSIDE, 1);
        assert_eq!(STROKE_POSITION_OUTSIDE, 2);
        assert_eq!(ARROWHEAD_NONE, 0);
        assert_eq!(ARROWHEAD_ARROW, 1);
        assert_eq!(ARROWHEAD_CIRCLE, 2);
        assert_eq!(VERTEX_STRAIGHT, 0);
        assert_eq!(VERTEX_MIRRORED, 1);
        assert_eq!(VERTEX_ASYMMETRIC, 2);
        assert_eq!(VERTEX_DISCONNECTED, 3);
        assert_eq!(FILL_RULE_NONZERO, 0);
        assert_eq!(FILL_RULE_EVENODD, 1);
        assert_eq!(IMAGE_FIT_FILL, 0);
        assert_eq!(IMAGE_FIT_CONTAIN, 1);
        assert_eq!(IMAGE_FIT_COVER, 2);
        assert_eq!(HANDLE_FLAG_IN, 0b01);
        assert_eq!(HANDLE_FLAG_OUT, 0b10);
        assert_eq!(CORE_FLAG_VISIBLE, 0x01);
        assert_eq!(CORE_FLAG_CLIP_CONTENT, 0x02);
        assert_eq!(CORE_FLAG_FLIP_HORIZONTAL, 0x04);
        assert_eq!(ZOOM_LADDER.len(), 7);
        assert_eq!(ZOOM_LADDER[0], 0.1);
        assert_eq!(ZOOM_LADDER[6], 8.0);
        assert_eq!(LOD_SHADOWS, 0.25);
        assert_eq!(LOD_SOLID_FILLS, 0.35);
        assert_eq!(LOD_HIDE_TEXT, 0.12);
    }
}
