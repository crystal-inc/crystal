// Flat shape record mirrored from the TS delta boundary. One per node; the
// hierarchy is reconstructed from `parent` links (engine model), not stored
// as a child list on the shape.

use crate::delta::generated_layout::{KIND_FRAME, KIND_RECT};

/// Supported node kinds. Maps from the `KIND_*` byte constants in the
/// generated layout. An unknown kind value is a hard error upstream
/// (fail-fast), never a silent default.
#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Rect,
    Frame,
}

impl Kind {
    /// Map a raw kind byte to a `Kind`, or `None` if the value is unrecognised.
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            KIND_RECT => Some(Kind::Rect),
            KIND_FRAME => Some(Kind::Frame),
            _ => None,
        }
    }
}

/// A single mirrored shape. `parent == 0` means root (no parent).
#[derive(Clone, Debug)]
pub struct Shape {
    pub id: u32,
    pub parent: u32,
    pub kind: Kind,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    pub opacity: f32,
    pub visible: bool,
    pub clip_content: bool,
    // Opaque RGBA stored in the TS packer's byte order (0xRRGGBBAA). Kept raw.
    pub fill_rgba: u32,
    pub corner_radius: [f32; 4],
}
