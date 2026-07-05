// Flat shape record mirrored from the TS delta boundary. One per node; the
// hierarchy is reconstructed from `parent` links (engine model), not stored
// as a child list on the shape.

use crate::delta::generated_layout_v2::{
    KIND_ARROW, KIND_ELLIPSE, KIND_FRAME, KIND_IMAGE, KIND_INSTANCE, KIND_LINE, KIND_PATH,
    KIND_RECT, KIND_SECTION, KIND_SLICE, KIND_TEXT,
};

use super::paint_data::{BlendMode, Effect, Fill, ImageRef, PathData, PointsData, Stroke};
use crate::text::doc::TextData;

/// Supported node kinds. Maps from the `KIND_*` byte constants in the
/// generated layout. An unknown kind value is a hard error upstream
/// (fail-fast), never a silent default.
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
    /// A component instance (C.7, §14.5). A `frame`-typed engine node carrying
    /// the `instance` component; on the wire it is its OWN kind so the mirror
    /// snapshots its variant subtree to an offscreen surface instead of painting
    /// a bare frame body. The interned variant id rides in CORE `_reserved` and
    /// lands on `Shape::instance_variant`.
    Instance,
    /// A text node (phase 5). Its decoded paragraphs/spans land on `Shape::text`.
    Text,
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
            KIND_INSTANCE => Some(Kind::Instance),
            KIND_TEXT => Some(Kind::Text),
            _ => None,
        }
    }
}

/// A single mirrored shape. `parent == 0` means root (no parent).
///
/// Paint sections (`fills` / `strokes` / `effects` / `points` / `path` /
/// `image`) come straight off the wire; the render layer interprets them at
/// paint time.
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
    /// Decoded text container — `text` kind only; `None` for every other kind.
    pub text: Option<TextData>,
    /// The interned id of the variant subtree an `instance` node snapshots (C.7).
    /// `Some(id)` ONLY when `kind == Instance` and the wire `_reserved` was
    /// non-zero (a live, serializable variant); `Some(0)` is normalised to `None`
    /// by the reader — a missing/unresolvable variant snapshots nothing.
    pub instance_variant: Option<u32>,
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
            text: None,
            instance_variant: None,
        }
    }
}
