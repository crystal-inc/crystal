// Flat shape record mirrored from the TS delta boundary. One per node; the
// hierarchy is reconstructed from `parent` links (engine model), not stored
// as a child list on the shape.

use crate::delta::generated_layout_v2::{
    KIND_ARROW, KIND_ELLIPSE, KIND_FRAME, KIND_IMAGE, KIND_LINE, KIND_PATH, KIND_RECT,
    KIND_SECTION, KIND_SLICE,
};

use super::paint_data::{BlendMode, Effect, Fill, ImageRef, PathData, PointsData, Stroke};

/// Supported node kinds. Maps from the `KIND_*` byte constants in the
/// generated layout (v1's rect/frame bytes are identical to v2's). An unknown
/// kind value is a hard error upstream (fail-fast), never a silent default.
/// `text` (10) is deliberately NOT mapped — text is phase 5; the serializer
/// never emits it, so the reader fails fast on drift.
#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Rect,
    Frame,
    Ellipse,
    Line,
    Arrow,
    Path,
    Slice,
    Section,
    Image,
}

impl Kind {
    /// Map a raw kind byte to a `Kind`, or `None` if the value is unrecognised.
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            KIND_RECT => Some(Kind::Rect),
            KIND_FRAME => Some(Kind::Frame),
            KIND_ELLIPSE => Some(Kind::Ellipse),
            KIND_LINE => Some(Kind::Line),
            KIND_ARROW => Some(Kind::Arrow),
            KIND_PATH => Some(Kind::Path),
            KIND_SLICE => Some(Kind::Slice),
            KIND_SECTION => Some(Kind::Section),
            KIND_IMAGE => Some(Kind::Image),
            _ => None,
        }
    }
}

/// A single mirrored shape (v2). `parent == 0` means root (no parent).
///
/// Paint sections (`fills` / `strokes` / `effects` / `points` / `path` /
/// `image`) come from the v2 wire; the v1 reader leaves them at their
/// defaults. `fill_rgba` is the LEGACY v1 single solid fill — kept so
/// `render/paint.rs` keeps painting between A.6 and A.8 (the v2 reader bridges
/// the first visible solid fill into it); removed in A.8.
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
    pub flip_horizontal: bool,
    pub blend_mode: BlendMode,
    // Corner order [tl, tr, br, bl] (engine model).
    pub corner_radius: [f32; 4],
    pub corner_smoothing: f32,
    pub fills: Vec<Fill>,
    pub strokes: Vec<Stroke>,
    pub effects: Vec<Effect>,
    /// Polyline data — line/arrow kinds only.
    pub points: Option<PointsData>,
    pub path: Option<PathData>,
    pub image: Option<ImageRef>,
    /// LEGACY v1 packed `0xRRGGBBAA` (alpha premultiplied by fill opacity).
    /// Removed in A.8.
    pub fill_rgba: u32,
}

impl Default for Shape {
    /// A neutral base shape for construction sites that only care about a few
    /// fields (`..Shape::default()`): visible, fully opaque, normal blend,
    /// no paint sections. Geometry zeroed.
    fn default() -> Self {
        Self {
            id: 0,
            parent: 0,
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            rotation: 0.0,
            opacity: 1.0,
            visible: true,
            clip_content: false,
            flip_horizontal: false,
            blend_mode: BlendMode::Normal,
            corner_radius: [0.0; 4],
            corner_smoothing: 0.0,
            fills: Vec::new(),
            strokes: Vec::new(),
            effects: Vec::new(),
            points: None,
            path: None,
            image: None,
            fill_rgba: 0,
        }
    }
}
