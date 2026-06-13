// Pure paint/section data mirrored from the v2 delta wire (written by the TS
// `encodeSections.ts`). NO Skia imports — these are plain decoded values; the
// render layer converts them into `skia_safe` constructs at paint time.
//
// All colors are packed `0xRRGGBBAA` u32 with STRAIGHT alpha — the alpha byte
// is the color's own channel only; fill/stroke `opacity` travels as its own
// f32 field and is never premultiplied here (unlike the legacy v1 packer).

// Every wire enum byte (blend modes, effect types, stroke positions,
// arrowheads, vertex types, fill rules, image fits) comes from the generated
// layout — one schema (`delta-v2.json`) feeds both the TS writer and this
// reader, so the two sides can't drift.
use crate::delta::generated_layout_v2::{
    ARROWHEAD_ARROW, ARROWHEAD_CIRCLE, ARROWHEAD_NONE, BLEND_COLOR, BLEND_COLOR_BURN,
    BLEND_COLOR_DODGE, BLEND_DARKEN, BLEND_DIFFERENCE, BLEND_EXCLUSION, BLEND_HARD_LIGHT,
    BLEND_HUE, BLEND_LIGHTEN, BLEND_LUMINOSITY, BLEND_MULTIPLY, BLEND_NORMAL, BLEND_OVERLAY,
    BLEND_PASS_THROUGH, BLEND_SATURATION, BLEND_SCREEN, BLEND_SOFT_LIGHT, EFFECT_BACKGROUND_BLUR,
    EFFECT_BLUR, EFFECT_DROP_SHADOW, EFFECT_INNER_SHADOW, FILL_RULE_EVENODD, FILL_RULE_NONZERO,
    IMAGE_FIT_CONTAIN, IMAGE_FIT_COVER, IMAGE_FIT_FILL, STROKE_POSITION_CENTER,
    STROKE_POSITION_INSIDE, STROKE_POSITION_OUTSIDE, VERTEX_ASYMMETRIC, VERTEX_DISCONNECTED,
    VERTEX_MIRRORED, VERTEX_STRAIGHT,
};

/// Blend mode, built from the generated `BLEND_*` byte constants. Fill/stroke
/// blend bytes are never 0 (the writer maps absent → normal); `PassThrough`
/// only appears on container CORE blend bytes (the D4 mapping).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BlendMode {
    PassThrough,
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

impl BlendMode {
    /// Map a raw blend byte to a `BlendMode`, or `None` if unrecognised
    /// (fail-fast upstream — never a silent default).
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            BLEND_PASS_THROUGH => Some(BlendMode::PassThrough),
            BLEND_NORMAL => Some(BlendMode::Normal),
            BLEND_MULTIPLY => Some(BlendMode::Multiply),
            BLEND_SCREEN => Some(BlendMode::Screen),
            BLEND_OVERLAY => Some(BlendMode::Overlay),
            BLEND_DARKEN => Some(BlendMode::Darken),
            BLEND_LIGHTEN => Some(BlendMode::Lighten),
            BLEND_COLOR_DODGE => Some(BlendMode::ColorDodge),
            BLEND_COLOR_BURN => Some(BlendMode::ColorBurn),
            BLEND_HARD_LIGHT => Some(BlendMode::HardLight),
            BLEND_SOFT_LIGHT => Some(BlendMode::SoftLight),
            BLEND_DIFFERENCE => Some(BlendMode::Difference),
            BLEND_EXCLUSION => Some(BlendMode::Exclusion),
            BLEND_HUE => Some(BlendMode::Hue),
            BLEND_SATURATION => Some(BlendMode::Saturation),
            BLEND_COLOR => Some(BlendMode::Color),
            BLEND_LUMINOSITY => Some(BlendMode::Luminosity),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            BlendMode::PassThrough => BLEND_PASS_THROUGH,
            BlendMode::Normal => BLEND_NORMAL,
            BlendMode::Multiply => BLEND_MULTIPLY,
            BlendMode::Screen => BLEND_SCREEN,
            BlendMode::Overlay => BLEND_OVERLAY,
            BlendMode::Darken => BLEND_DARKEN,
            BlendMode::Lighten => BLEND_LIGHTEN,
            BlendMode::ColorDodge => BLEND_COLOR_DODGE,
            BlendMode::ColorBurn => BLEND_COLOR_BURN,
            BlendMode::HardLight => BLEND_HARD_LIGHT,
            BlendMode::SoftLight => BLEND_SOFT_LIGHT,
            BlendMode::Difference => BLEND_DIFFERENCE,
            BlendMode::Exclusion => BLEND_EXCLUSION,
            BlendMode::Hue => BLEND_HUE,
            BlendMode::Saturation => BLEND_SATURATION,
            BlendMode::Color => BLEND_COLOR,
            BlendMode::Luminosity => BLEND_LUMINOSITY,
        }
    }
}

/// One gradient stop: position in [0, 1] + straight-alpha `0xRRGGBBAA`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GradientStop {
    pub position: f32,
    pub rgba: u32,
}

/// A paint, shared by fills and strokes. Solid carries a single straight-alpha
/// color; gradients carry their stop list + per-type geometry params.
#[derive(Clone, Debug, PartialEq)]
pub enum Paint {
    Solid {
        rgba: u32,
    },
    Linear {
        stops: Vec<GradientStop>,
        /// Degrees.
        angle: f32,
    },
    Radial {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        radius: (f32, f32),
    },
    Angular {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        /// Degrees.
        angle: f32,
    },
    Diamond {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        radius: (f32, f32),
    },
}

/// One fill of a shape's fill list (bottom-to-top paint order, engine model).
#[derive(Clone, Debug, PartialEq)]
pub struct Fill {
    pub visible: bool,
    pub blend_mode: BlendMode,
    /// Fill-level opacity in [0, 1] — multiplies the paint's own alpha.
    pub opacity: f32,
    pub paint: Paint,
}

/// Stroke alignment relative to the shape outline.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StrokePosition {
    Center,
    Inside,
    Outside,
}

impl StrokePosition {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            STROKE_POSITION_CENTER => Some(StrokePosition::Center),
            STROKE_POSITION_INSIDE => Some(StrokePosition::Inside),
            STROKE_POSITION_OUTSIDE => Some(StrokePosition::Outside),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            StrokePosition::Center => STROKE_POSITION_CENTER,
            StrokePosition::Inside => STROKE_POSITION_INSIDE,
            StrokePosition::Outside => STROKE_POSITION_OUTSIDE,
        }
    }
}

/// One stroke of a shape's stroke list.
#[derive(Clone, Debug, PartialEq)]
pub struct Stroke {
    pub visible: bool,
    pub blend_mode: BlendMode,
    pub position: StrokePosition,
    pub opacity: f32,
    /// World units.
    pub width: f32,
    pub paint: Paint,
}

/// Effect type, built from the generated `EFFECT_*` byte constants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectKind {
    DropShadow,
    InnerShadow,
    Blur,
    BackgroundBlur,
}

impl EffectKind {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            EFFECT_DROP_SHADOW => Some(EffectKind::DropShadow),
            EFFECT_INNER_SHADOW => Some(EffectKind::InnerShadow),
            EFFECT_BLUR => Some(EffectKind::Blur),
            EFFECT_BACKGROUND_BLUR => Some(EffectKind::BackgroundBlur),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            EffectKind::DropShadow => EFFECT_DROP_SHADOW,
            EffectKind::InnerShadow => EFFECT_INNER_SHADOW,
            EffectKind::Blur => EFFECT_BLUR,
            EffectKind::BackgroundBlur => EFFECT_BACKGROUND_BLUR,
        }
    }
}

/// One visual effect. Shadow types use color/offset/spread; blur types only
/// `radius` (the writer zeroes the rest).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Effect {
    pub kind: EffectKind,
    pub visible: bool,
    /// Straight-alpha `0xRRGGBBAA`; 0 when the effect carries no color.
    pub rgba: u32,
    pub offset: (f32, f32),
    pub radius: f32,
    pub spread: f32,
}

/// Arrowhead style at one end of a line/arrow.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArrowheadKind {
    None,
    Arrow,
    Circle,
}

impl ArrowheadKind {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            ARROWHEAD_NONE => Some(ArrowheadKind::None),
            ARROWHEAD_ARROW => Some(ArrowheadKind::Arrow),
            ARROWHEAD_CIRCLE => Some(ArrowheadKind::Circle),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            ArrowheadKind::None => ARROWHEAD_NONE,
            ArrowheadKind::Arrow => ARROWHEAD_ARROW,
            ArrowheadKind::Circle => ARROWHEAD_CIRCLE,
        }
    }
}

/// Polyline data for line/arrow kinds: ordered points + per-end arrowheads.
#[derive(Clone, Debug, PartialEq)]
pub struct PointsData {
    pub start_arrowhead: ArrowheadKind,
    pub end_arrowhead: ArrowheadKind,
    pub points: Vec<(f32, f32)>,
}

/// Bezier path fill rule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FillRule {
    NonZero,
    EvenOdd,
}

impl FillRule {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            FILL_RULE_NONZERO => Some(FillRule::NonZero),
            FILL_RULE_EVENODD => Some(FillRule::EvenOdd),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            FillRule::NonZero => FILL_RULE_NONZERO,
            FillRule::EvenOdd => FILL_RULE_EVENODD,
        }
    }
}

/// How a vertex's bezier handles relate (engine pen-tool model).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VertexType {
    Straight,
    Mirrored,
    Asymmetric,
    Disconnected,
}

impl VertexType {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            VERTEX_STRAIGHT => Some(VertexType::Straight),
            VERTEX_MIRRORED => Some(VertexType::Mirrored),
            VERTEX_ASYMMETRIC => Some(VertexType::Asymmetric),
            VERTEX_DISCONNECTED => Some(VertexType::Disconnected),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            VertexType::Straight => VERTEX_STRAIGHT,
            VertexType::Mirrored => VERTEX_MIRRORED,
            VertexType::Asymmetric => VERTEX_ASYMMETRIC,
            VertexType::Disconnected => VERTEX_DISCONNECTED,
        }
    }
}

/// One path vertex. Handles are `None` when the wire `handleFlags` bit is
/// cleared (the f32 slots are still carried on the wire, but ignored).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PathVertex {
    pub x: f32,
    pub y: f32,
    pub handle_in: Option<(f32, f32)>,
    pub handle_out: Option<(f32, f32)>,
    pub vertex_type: VertexType,
}

/// One sub-path of a bezier path.
#[derive(Clone, Debug, PartialEq)]
pub struct SubPath {
    pub closed: bool,
    pub vertices: Vec<PathVertex>,
}

/// Bezier path data for the `path` kind.
#[derive(Clone, Debug, PartialEq)]
pub struct PathData {
    pub fill_rule: FillRule,
    pub sub_paths: Vec<SubPath>,
}

/// How an image asset fits its node box.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageFit {
    Fill,
    Contain,
    Cover,
}

impl ImageFit {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            IMAGE_FIT_FILL => Some(ImageFit::Fill),
            IMAGE_FIT_CONTAIN => Some(ImageFit::Contain),
            IMAGE_FIT_COVER => Some(ImageFit::Cover),
            _ => None,
        }
    }

    /// Inverse of `from_byte` — the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            ImageFit::Fill => IMAGE_FIT_FILL,
            ImageFit::Contain => IMAGE_FIT_CONTAIN,
            ImageFit::Cover => IMAGE_FIT_COVER,
        }
    }
}

/// Reference to an interned image asset. By design, image BYTES cross via the
/// SEPARATE asset channel (`register_asset`), NOT the delta wire — only the
/// `asset_id` is in this wire record; the mirror resolves it against the
/// asset store at paint time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImageRef {
    pub asset_id: u32,
    pub fit: ImageFit,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blend_mode_round_trips_known_bytes() {
        assert_eq!(BlendMode::from_byte(0), Some(BlendMode::PassThrough));
        assert_eq!(BlendMode::from_byte(1), Some(BlendMode::Normal));
        assert_eq!(BlendMode::from_byte(2), Some(BlendMode::Multiply));
        assert_eq!(BlendMode::from_byte(16), Some(BlendMode::Luminosity));
        assert_eq!(BlendMode::from_byte(17), None);
    }

    #[test]
    fn wire_sub_enums_reject_unknown_bytes() {
        assert_eq!(StrokePosition::from_byte(2), Some(StrokePosition::Outside));
        assert_eq!(StrokePosition::from_byte(3), None);
        assert_eq!(EffectKind::from_byte(4), Some(EffectKind::BackgroundBlur));
        assert_eq!(EffectKind::from_byte(5), None);
        assert_eq!(ArrowheadKind::from_byte(2), Some(ArrowheadKind::Circle));
        assert_eq!(ArrowheadKind::from_byte(3), None);
        assert_eq!(VertexType::from_byte(3), Some(VertexType::Disconnected));
        assert_eq!(VertexType::from_byte(4), None);
        assert_eq!(FillRule::from_byte(1), Some(FillRule::EvenOdd));
        assert_eq!(FillRule::from_byte(2), None);
        assert_eq!(ImageFit::from_byte(2), Some(ImageFit::Cover));
        assert_eq!(ImageFit::from_byte(3), None);
    }
}
