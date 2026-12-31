// Pure paint/section data mirrored from the v2 delta wire (written by the TS
// `encodeSections.ts`). NO Skia imports: these are plain decoded values; the
// render layer converts them into `skia_safe` constructs at paint time.
//
// All colors are packed `0xRRGGBBAA` u32 with STRAIGHT alpha: the alpha byte
// is the color's own channel only; fill/stroke `opacity` travels as its own
// f32 field and is never premultiplied here (unlike the legacy v1 packer).

// Every wire enum byte (blend modes, effect types, stroke positions,
// arrowheads, vertex types, fill rules, image fits) comes from the generated
// layout: one schema (`delta-v2.json`) feeds both the TS writer and this
// reader, so the two sides can't drift.
use crate::delta::generated_layout_v2::{
    AUTO_RESIZE_AUTO_BOTH, AUTO_RESIZE_AUTO_HEIGHT, AUTO_RESIZE_AUTO_WIDTH, AUTO_RESIZE_FIXED,
    BLEND_COLOR, BLEND_COLOR_BURN, BLEND_COLOR_DODGE, BLEND_DARKEN, BLEND_DIFFERENCE,
    BLEND_EXCLUSION, BLEND_HARD_LIGHT, BLEND_HUE, BLEND_LIGHTEN, BLEND_LINEAR_BURN,
    BLEND_LINEAR_DODGE, BLEND_LUMINOSITY, BLEND_MULTIPLY, BLEND_NORMAL, BLEND_OVERLAY,
    BLEND_PASS_THROUGH, BLEND_SATURATION, BLEND_SCREEN, BLEND_SOFT_LIGHT, EFFECT_BACKGROUND_BLUR,
    EFFECT_BLUR, EFFECT_DROP_SHADOW, EFFECT_INNER_SHADOW, EFFECT_PROGRAM, ENDPOINT_ARROW,
    ENDPOINT_CIRCLE, ENDPOINT_NONE, ENDPOINT_ROUND, FILL_RULE_EVENODD, FILL_RULE_NONZERO,
    IMAGE_FIT_CONTAIN, IMAGE_FIT_COVER, IMAGE_FIT_FILL, LETTER_SPACING_UNIT_PERCENT,
    LETTER_SPACING_UNIT_PX, LINE_HEIGHT_UNIT_AUTO, LINE_HEIGHT_UNIT_PERCENT, LINE_HEIGHT_UNIT_PX,
    LIST_STYLE_CIRCLE, LIST_STYLE_DASH, LIST_STYLE_DECIMAL, LIST_STYLE_DOT, LIST_STYLE_LOWER_ALPHA,
    LIST_STYLE_LOWER_ROMAN, LIST_STYLE_NONE, LIST_STYLE_UPPER_ALPHA, LIST_STYLE_UPPER_ROMAN,
    STROKE_CAP_BUTT, STROKE_CAP_ROUND, STROKE_CAP_SQUARE, STROKE_POSITION_CENTER,
    STROKE_POSITION_INSIDE, STROKE_POSITION_OUTSIDE, TEXT_ALIGN_CENTER, TEXT_ALIGN_JUSTIFY,
    TEXT_ALIGN_LEFT, TEXT_ALIGN_RIGHT, TEXT_CASE_LOWER, TEXT_CASE_NONE, TEXT_CASE_SMALL_CAPS,
    TEXT_CASE_TITLE, TEXT_CASE_UPPER, TEXT_DECORATION_NONE, TEXT_DECORATION_STRIKE,
    TEXT_DECORATION_UNDERLINE, TEXT_DECORATION_UNDERLINE_STRIKE, TEXT_TRUNCATION_ENDING,
    TEXT_TRUNCATION_NONE, VERTEX_ASYMMETRIC, VERTEX_DISCONNECTED, VERTEX_MIRRORED, VERTEX_STRAIGHT,
    VERTICAL_ALIGN_BOTTOM, VERTICAL_ALIGN_MIDDLE, VERTICAL_ALIGN_TOP,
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
    /// Additive ("Plus lighter" / the mainstream tool's LINEAR_DODGE): native Skia `Plus`.
    LinearDodge,
    /// Subtractive (LINEAR_BURN): the darkening twin of `LinearDodge`. No native
    /// Skia mode; applied via the custom `linear_burn_blender` (`render::blend`).
    LinearBurn,
}

impl BlendMode {
    /// Map a raw blend byte to a `BlendMode`, or `None` if unrecognised
    /// (fail-fast upstream: never a silent default).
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
            BLEND_LINEAR_DODGE => Some(BlendMode::LinearDodge),
            BLEND_LINEAR_BURN => Some(BlendMode::LinearBurn),
            _ => None,
        }
    }

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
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
            BlendMode::LinearDodge => BLEND_LINEAR_DODGE,
            BlendMode::LinearBurn => BLEND_LINEAR_BURN,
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
///
/// Every gradient variant carries an optional `transform`: the 2×3 affine
/// (row-major `[m00, m01, m02, m10, m11, m12]`, box-space → gradient-unit-space)
/// authored on the paint. `None` = axis-aligned (the wire's `hasTransform` flag
/// was 0), rendered EXACTLY as before. `Some` = the full rotation/shear/scale
/// the axis-aligned `angle`/`center`/`radius` can't express; the paint walk
/// applies it as the Skia local matrix (`render/paints.rs`).
#[derive(Clone, Debug, PartialEq)]
pub enum Paint {
    Solid {
        rgba: u32,
    },
    Image {
        image: ImageRef,
    },
    /// A user-authored program paint (schema v16). `wire_id` names a program
    /// registered through the resource channel; `knobs` are its input floats.
    Program {
        wire_id: u32,
        knobs: Vec<f32>,
    },
    Linear {
        stops: Vec<GradientStop>,
        /// Degrees.
        angle: f32,
        transform: Option<[f32; 6]>,
    },
    Radial {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        radius: (f32, f32),
        transform: Option<[f32; 6]>,
    },
    Angular {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        /// Degrees.
        angle: f32,
        transform: Option<[f32; 6]>,
    },
    Diamond {
        stops: Vec<GradientStop>,
        center: (f32, f32),
        radius: (f32, f32),
        transform: Option<[f32; 6]>,
    },
}

/// One fill of a shape's fill list (bottom-to-top paint order, engine model).
#[derive(Clone, Debug, PartialEq)]
pub struct Fill {
    pub visible: bool,
    pub blend_mode: BlendMode,
    /// Fill-level opacity in [0, 1]: multiplies the paint's own alpha.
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

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            StrokePosition::Center => STROKE_POSITION_CENTER,
            StrokePosition::Inside => STROKE_POSITION_INSIDE,
            StrokePosition::Outside => STROKE_POSITION_OUTSIDE,
        }
    }
}

/// Dash line-cap: how each dash segment's ends are shaped. Maps 1:1 to Skia's
/// `PaintCap` (`Butt` / `Round` / `Square`). Solid (un-dashed) strokes keep the
/// default `Butt`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StrokeCap {
    Butt,
    Round,
    Square,
}

impl StrokeCap {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            STROKE_CAP_BUTT => Some(StrokeCap::Butt),
            STROKE_CAP_ROUND => Some(StrokeCap::Round),
            STROKE_CAP_SQUARE => Some(StrokeCap::Square),
            _ => None,
        }
    }

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            StrokeCap::Butt => STROKE_CAP_BUTT,
            StrokeCap::Round => STROKE_CAP_ROUND,
            StrokeCap::Square => STROKE_CAP_SQUARE,
        }
    }
}

/// One stroke of a shape's stroke list.
#[derive(Clone, Debug, PartialEq)]
pub struct Stroke {
    pub visible: bool,
    pub blend_mode: BlendMode,
    pub position: StrokePosition,
    /// Dash segment cap (default `Butt`).
    pub cap: StrokeCap,
    pub opacity: f32,
    /// World units.
    pub width: f32,
    /// Dash pattern: alternating on/off arc-lengths (world units) along the
    /// nominal silhouette. Empty = a solid stroke.
    pub dash: Vec<f32>,
    /// Dash phase: offset into the pattern at the contour start (Skia `phase`).
    pub dash_phase: f32,
    pub paint: Paint,
    /// PER-SIDE stroke border contour (task 4.7). `None` for a UNIFORM stroke:
    /// the render pass Skia-strokes the silhouette at `width` exactly as before
    /// (byte-identical). `Some` for a per-side rectangle stroke: the engine
    /// transported its precomputed `[outer, inner]` even-odd contour (the SAME
    /// `borderRegion` output the hit-test + SVG export use) through the PATH
    /// section AFTER the paint; the render pass FILLS this contour with the
    /// stroke paint instead of Skia-stroking a silhouette, so different top/
    /// right/bottom/left widths and corner radii paint seamlessly. The stored
    /// `fill_rule` is always `EvenOdd` (the border is `outer XOR inner`).
    pub border_contour: Option<PathData>,
}

/// Effect type, built from the generated `EFFECT_*` byte constants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EffectKind {
    DropShadow,
    InnerShadow,
    Blur,
    BackgroundBlur,
    /// A user-authored program effect (schema v16); the payload rides on
    /// `Effect::program`.
    Program,
}

impl EffectKind {
    /// Every kind, for the passes that must ask each one a question.
    ///
    /// Kept next to the enum and pinned by `all_covers_every_kind_the_wire_can_produce`,
    /// which derives the true set from `from_byte`: the one door a kind must
    /// come through to exist in a scene at all. The compiler cannot check an
    /// array against an enum, so a list living anywhere else would compile
    /// happily while silently skipping a new kind in every pass that iterates
    /// it: exactly the failure the effects registry exists to rule out.
    pub const ALL: [EffectKind; 5] = [
        EffectKind::DropShadow,
        EffectKind::InnerShadow,
        EffectKind::Blur,
        EffectKind::BackgroundBlur,
        EffectKind::Program,
    ];

    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            EFFECT_DROP_SHADOW => Some(EffectKind::DropShadow),
            EFFECT_INNER_SHADOW => Some(EffectKind::InnerShadow),
            EFFECT_BLUR => Some(EffectKind::Blur),
            EFFECT_BACKGROUND_BLUR => Some(EffectKind::BackgroundBlur),
            EFFECT_PROGRAM => Some(EffectKind::Program),
            _ => None,
        }
    }

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            EffectKind::DropShadow => EFFECT_DROP_SHADOW,
            EffectKind::InnerShadow => EFFECT_INNER_SHADOW,
            EffectKind::Blur => EFFECT_BLUR,
            EffectKind::BackgroundBlur => EFFECT_BACKGROUND_BLUR,
            EffectKind::Program => EFFECT_PROGRAM,
        }
    }
}

/// The program an effect runs and the knob values it was authored with.
#[derive(Clone, Debug, PartialEq)]
pub struct ProgramUse {
    pub wire_id: u32,
    pub knobs: Box<[f32]>,
    /// How far an EFFECT program's output may reach outside its node's box, in
    /// layer units: the registered definition's declared bleed. Not on the
    /// wire: the renderer resolves it from the definition (0 until one is
    /// registered), so the node's painted reach can be read off the shape.
    pub bleed: f32,
}

/// One visual effect. Shadow types use color/offset/spread; blur types only
/// `radius` (the writer zeroes the rest).
#[derive(Clone, Debug, PartialEq)]
pub struct Effect {
    pub kind: EffectKind,
    pub visible: bool,
    /// How the effect result composites onto what's beneath it. The writer maps
    /// an absent blend to `Normal` (never `PassThrough`), same as fills/strokes;
    /// shadow kinds honor it in the render pass (`set_blend_mode`).
    pub blend_mode: BlendMode,
    /// Straight-alpha `0xRRGGBBAA`; 0 when the effect carries no color.
    pub rgba: u32,
    pub offset: (f32, f32),
    pub radius: f32,
    pub spread: f32,
    /// `Some` exactly when `kind == EffectKind::Program`.
    pub program: Option<ProgramUse>,
}

/// Stroke termination at one end of a line/arrow.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EndpointKind {
    None,
    Arrow,
    Circle,
    Round,
}

impl EndpointKind {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            ENDPOINT_NONE => Some(EndpointKind::None),
            ENDPOINT_ARROW => Some(EndpointKind::Arrow),
            ENDPOINT_CIRCLE => Some(EndpointKind::Circle),
            ENDPOINT_ROUND => Some(EndpointKind::Round),
            _ => None,
        }
    }

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            EndpointKind::None => ENDPOINT_NONE,
            EndpointKind::Arrow => ENDPOINT_ARROW,
            EndpointKind::Circle => ENDPOINT_CIRCLE,
            EndpointKind::Round => ENDPOINT_ROUND,
        }
    }
}

/// Polyline data for line/arrow kinds: ordered points + per-end arrowheads.
#[derive(Clone, Debug, PartialEq)]
pub struct PointsData {
    pub start_endpoint: EndpointKind,
    pub end_endpoint: EndpointKind,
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

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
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

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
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
///
/// `effective_areas` is the 8c.3 geometry-LOD weight cache: the per-vertex
/// Visvalingam-Whyatt effective-area (doubled-area units), index-aligned to
/// `vertices`, computed ONCE on delta-apply by `apply_delta_v2` for high-vertex
/// paths and consumed by the paint-time simplification filter
/// (`scene::path_simplify`). It is render-core-INTERNAL: it never crosses back
/// into `@repo/engine`, and it does NOT mutate `vertices` (the stored path is
/// the full path; simplification is a draw-time filter only). EMPTY when the path
/// was below the simplify gate (`SIMPLIFY_MIN_VERTICES`): the sentinel for "use
/// the full vertex list, no LOD". Not part of wire equality semantics, but kept
/// in `PartialEq` so a round-trip is exact.
#[derive(Clone, Debug, PartialEq)]
pub struct SubPath {
    pub closed: bool,
    pub vertices: Vec<PathVertex>,
    /// Per-vertex VW effective-area weights (8c.3); empty = not simplified.
    pub effective_areas: Vec<f32>,
}

impl SubPath {
    /// A sub-path with NO simplification weights yet (`effective_areas` empty:
    /// the "use the full vertex list" sentinel). The parser populates the weights
    /// separately for high-vertex paths (8c.3); every other construction site
    /// (small paths, tests, stroke/effect builders) goes through here.
    pub fn new(closed: bool, vertices: Vec<PathVertex>) -> Self {
        Self {
            closed,
            vertices,
            effective_areas: Vec::new(),
        }
    }
}

/// Bezier path data for the `path` kind.
///
/// `bounds` is the contour's exact local extent, derived once from the vertices
/// at construction (`scene::path_bounds`): the vertices are NOT bound to the
/// node's box, and every consumer that clips, culls, indexes or frames the node
/// reads this instead of re-walking the vertices each frame. It is a function of
/// `sub_paths`, so it adds nothing to equality. Construct through
/// [`PathData::new`] and do not move vertices afterwards (re-weighting
/// `effective_areas` or toggling nothing geometric is fine).
#[derive(Clone, Debug, PartialEq)]
pub struct PathData {
    pub fill_rule: FillRule,
    pub sub_paths: Vec<SubPath>,
    bounds: Option<[f32; 4]>,
}

impl PathData {
    pub fn new(fill_rule: FillRule, sub_paths: Vec<SubPath>) -> Self {
        let bounds = super::path_bounds::contour_bounds(&sub_paths);
        Self {
            fill_rule,
            sub_paths,
            bounds,
        }
    }

    /// `[left, top, right, bottom]` of the drawn contour in the coordinates the
    /// vertices are authored in (the committed box), or `None` for an empty or
    /// non-finite contour.
    pub fn bounds(&self) -> Option<[f32; 4]> {
        self.bounds
    }
}

// `crop` / `tile` fit bytes. The generated enum front-loads only
// fill/contain/cover (0/1/2); the wire reserves 3/4 for crop/tile. Kept LOCAL
// here (not in the generated layout) so this hand-written record never depends
// on a schema regen: the values match what a front-loaded IMAGE_FIT_CROP/TILE
// would carry, so this reader and the TS writer's `imageFitByte` agree.
const IMAGE_FIT_CROP: u8 = 3;
const IMAGE_FIT_TILE: u8 = 4;

/// How an image asset fits its node box. `Crop` selects a source sub-region
/// (via `ImageRef::crop`); `Tile` repeats the source (scaled by
/// `ImageRef::tile_scale`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ImageFit {
    #[default]
    Fill,
    Contain,
    Cover,
    Crop,
    Tile,
}

impl ImageFit {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            IMAGE_FIT_FILL => Some(ImageFit::Fill),
            IMAGE_FIT_CONTAIN => Some(ImageFit::Contain),
            IMAGE_FIT_COVER => Some(ImageFit::Cover),
            IMAGE_FIT_CROP => Some(ImageFit::Crop),
            IMAGE_FIT_TILE => Some(ImageFit::Tile),
            _ => None,
        }
    }

    /// Inverse of `from_byte`: the canonical wire byte (used by the v2 dump).
    pub fn to_byte(self) -> u8 {
        match self {
            ImageFit::Fill => IMAGE_FIT_FILL,
            ImageFit::Contain => IMAGE_FIT_CONTAIN,
            ImageFit::Cover => IMAGE_FIT_COVER,
            ImageFit::Crop => IMAGE_FIT_CROP,
            ImageFit::Tile => IMAGE_FIT_TILE,
        }
    }
}

/// Reference to an interned image asset. By design, image BYTES cross via the
/// SEPARATE asset channel (`register_asset`), NOT the delta wire: only the
/// `asset_id` is in this wire record; the mirror resolves it against the
/// asset store at paint time.
///
/// The optional tone / crop / tile blocks (P2/P3) are flags-gated on the wire,
/// so a plain image record stays 8 bytes and only carries the parameters it
/// actually uses. `Eq` is dropped (the payload is `f32`); `PartialEq` stays.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ImageRef {
    pub asset_id: u32,
    pub fit: ImageFit,
    /// 7 tone adjustments (exposure, contrast, saturation, temperature, tint,
    /// highlights, shadows), each in `[-1, 1]`. `None` = neutral (no filter).
    pub adjust: Option<[f32; 7]>,
    /// Crop transform: a row-major 2×3 affine `[a, b, tx, c, d, ty]` in
    /// normalized source space. `None` = full image. Used when `fit == Crop`.
    pub crop: Option<[f32; 6]>,
    /// Tile repetition scale. `None` = 1. Used when `fit == Tile`.
    pub tile_scale: Option<f32>,
    /// Drawn larger than its own pixels, each pixel is a hard-edged block
    /// (CSS `image-rendering: pixelated`) instead of blending into its
    /// neighbours. `false` = smooth.
    pub pixelated: bool,
}

// -- TEXT section sub-enums --------------------------------------------------
// Decoded text-schema unions, built from the generated `TEXT_*` byte constants.
// Each defaults to its byte-0 variant so a `TextData::default()` is the neutral
// "untouched" container (used by `Shape::default`).

/// Paragraph horizontal alignment.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

impl TextAlign {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            TEXT_ALIGN_LEFT => Some(TextAlign::Left),
            TEXT_ALIGN_CENTER => Some(TextAlign::Center),
            TEXT_ALIGN_RIGHT => Some(TextAlign::Right),
            TEXT_ALIGN_JUSTIFY => Some(TextAlign::Justify),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            TextAlign::Left => TEXT_ALIGN_LEFT,
            TextAlign::Center => TEXT_ALIGN_CENTER,
            TextAlign::Right => TEXT_ALIGN_RIGHT,
            TextAlign::Justify => TEXT_ALIGN_JUSTIFY,
        }
    }
}

/// Text-case transform applied to a span.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TextCase {
    #[default]
    None,
    Upper,
    Lower,
    Title,
    SmallCaps,
}

impl TextCase {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            TEXT_CASE_NONE => Some(TextCase::None),
            TEXT_CASE_UPPER => Some(TextCase::Upper),
            TEXT_CASE_LOWER => Some(TextCase::Lower),
            TEXT_CASE_TITLE => Some(TextCase::Title),
            TEXT_CASE_SMALL_CAPS => Some(TextCase::SmallCaps),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            TextCase::None => TEXT_CASE_NONE,
            TextCase::Upper => TEXT_CASE_UPPER,
            TextCase::Lower => TEXT_CASE_LOWER,
            TextCase::Title => TEXT_CASE_TITLE,
            TextCase::SmallCaps => TEXT_CASE_SMALL_CAPS,
        }
    }
}

/// Text-decoration union (underline / strike compose into a single state).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TextDecoration {
    #[default]
    None,
    Underline,
    Strike,
    UnderlineStrike,
}

impl TextDecoration {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            TEXT_DECORATION_NONE => Some(TextDecoration::None),
            TEXT_DECORATION_UNDERLINE => Some(TextDecoration::Underline),
            TEXT_DECORATION_STRIKE => Some(TextDecoration::Strike),
            TEXT_DECORATION_UNDERLINE_STRIKE => Some(TextDecoration::UnderlineStrike),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            TextDecoration::None => TEXT_DECORATION_NONE,
            TextDecoration::Underline => TEXT_DECORATION_UNDERLINE,
            TextDecoration::Strike => TEXT_DECORATION_STRIKE,
            TextDecoration::UnderlineStrike => TEXT_DECORATION_UNDERLINE_STRIKE,
        }
    }
}

/// Line-height unit tag.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum LineHeightUnit {
    #[default]
    Auto,
    Px,
    Percent,
}

impl LineHeightUnit {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            LINE_HEIGHT_UNIT_AUTO => Some(LineHeightUnit::Auto),
            LINE_HEIGHT_UNIT_PX => Some(LineHeightUnit::Px),
            LINE_HEIGHT_UNIT_PERCENT => Some(LineHeightUnit::Percent),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            LineHeightUnit::Auto => LINE_HEIGHT_UNIT_AUTO,
            LineHeightUnit::Px => LINE_HEIGHT_UNIT_PX,
            LineHeightUnit::Percent => LINE_HEIGHT_UNIT_PERCENT,
        }
    }
}

/// Letter-spacing unit tag.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum LetterSpacingUnit {
    #[default]
    Px,
    Percent,
}

impl LetterSpacingUnit {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            LETTER_SPACING_UNIT_PX => Some(LetterSpacingUnit::Px),
            LETTER_SPACING_UNIT_PERCENT => Some(LetterSpacingUnit::Percent),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            LetterSpacingUnit::Px => LETTER_SPACING_UNIT_PX,
            LetterSpacingUnit::Percent => LETTER_SPACING_UNIT_PERCENT,
        }
    }
}

/// Vertical alignment of the whole text block inside its box.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum VerticalAlign {
    #[default]
    Top,
    Middle,
    Bottom,
}

impl VerticalAlign {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            VERTICAL_ALIGN_TOP => Some(VerticalAlign::Top),
            VERTICAL_ALIGN_MIDDLE => Some(VerticalAlign::Middle),
            VERTICAL_ALIGN_BOTTOM => Some(VerticalAlign::Bottom),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            VerticalAlign::Top => VERTICAL_ALIGN_TOP,
            VerticalAlign::Middle => VERTICAL_ALIGN_MIDDLE,
            VerticalAlign::Bottom => VERTICAL_ALIGN_BOTTOM,
        }
    }
}

/// Truncation policy for overflowing text.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TextTruncation {
    #[default]
    None,
    Ending,
}

impl TextTruncation {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            TEXT_TRUNCATION_NONE => Some(TextTruncation::None),
            TEXT_TRUNCATION_ENDING => Some(TextTruncation::Ending),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            TextTruncation::None => TEXT_TRUNCATION_NONE,
            TextTruncation::Ending => TEXT_TRUNCATION_ENDING,
        }
    }
}

/// Box auto-resize mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum AutoResize {
    #[default]
    Fixed,
    AutoHeight,
    AutoWidth,
    AutoBoth,
}

impl AutoResize {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            AUTO_RESIZE_FIXED => Some(AutoResize::Fixed),
            AUTO_RESIZE_AUTO_HEIGHT => Some(AutoResize::AutoHeight),
            AUTO_RESIZE_AUTO_WIDTH => Some(AutoResize::AutoWidth),
            AUTO_RESIZE_AUTO_BOTH => Some(AutoResize::AutoBoth),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            AutoResize::Fixed => AUTO_RESIZE_FIXED,
            AutoResize::AutoHeight => AUTO_RESIZE_AUTO_HEIGHT,
            AutoResize::AutoWidth => AUTO_RESIZE_AUTO_WIDTH,
            AutoResize::AutoBoth => AUTO_RESIZE_AUTO_BOTH,
        }
    }
}

/// List marker style for a paragraph.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ListStyle {
    #[default]
    None,
    Dot,
    Dash,
    Circle,
    Decimal,
    LowerAlpha,
    UpperAlpha,
    LowerRoman,
    UpperRoman,
}

impl ListStyle {
    pub fn from_byte(value: u8) -> Option<Self> {
        match value {
            LIST_STYLE_NONE => Some(ListStyle::None),
            LIST_STYLE_DOT => Some(ListStyle::Dot),
            LIST_STYLE_DASH => Some(ListStyle::Dash),
            LIST_STYLE_CIRCLE => Some(ListStyle::Circle),
            LIST_STYLE_DECIMAL => Some(ListStyle::Decimal),
            LIST_STYLE_LOWER_ALPHA => Some(ListStyle::LowerAlpha),
            LIST_STYLE_UPPER_ALPHA => Some(ListStyle::UpperAlpha),
            LIST_STYLE_LOWER_ROMAN => Some(ListStyle::LowerRoman),
            LIST_STYLE_UPPER_ROMAN => Some(ListStyle::UpperRoman),
            _ => None,
        }
    }

    pub fn to_byte(self) -> u8 {
        match self {
            ListStyle::None => LIST_STYLE_NONE,
            ListStyle::Dot => LIST_STYLE_DOT,
            ListStyle::Dash => LIST_STYLE_DASH,
            ListStyle::Circle => LIST_STYLE_CIRCLE,
            ListStyle::Decimal => LIST_STYLE_DECIMAL,
            ListStyle::LowerAlpha => LIST_STYLE_LOWER_ALPHA,
            ListStyle::UpperAlpha => LIST_STYLE_UPPER_ALPHA,
            ListStyle::LowerRoman => LIST_STYLE_LOWER_ROMAN,
            ListStyle::UpperRoman => LIST_STYLE_UPPER_ROMAN,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_covers_every_kind_the_wire_can_produce() {
        // The true set of kinds, derived rather than restated: a kind that no
        // byte decodes to cannot reach a scene, and one that decodes but is
        // missing from `ALL` would be skipped by every pass that iterates it;
        // silently, since neither the compiler nor a length check can see it.
        let mut from_wire: Vec<EffectKind> =
            (0..=u8::MAX).filter_map(EffectKind::from_byte).collect();
        from_wire.dedup();

        assert_eq!(
            from_wire.len(),
            EffectKind::ALL.len(),
            "ALL lists exactly the kinds the wire can produce: {from_wire:?} vs {:?}",
            EffectKind::ALL,
        );
        for kind in from_wire {
            assert!(
                EffectKind::ALL.contains(&kind),
                "{kind:?} is missing from ALL"
            );
        }
    }

    #[test]
    fn blend_mode_round_trips_known_bytes() {
        assert_eq!(BlendMode::from_byte(0), Some(BlendMode::PassThrough));
        assert_eq!(BlendMode::from_byte(1), Some(BlendMode::Normal));
        assert_eq!(BlendMode::from_byte(2), Some(BlendMode::Multiply));
        assert_eq!(BlendMode::from_byte(16), Some(BlendMode::Luminosity));
        assert_eq!(BlendMode::from_byte(17), Some(BlendMode::LinearDodge));
        assert_eq!(BlendMode::from_byte(18), Some(BlendMode::LinearBurn));
        assert_eq!(BlendMode::from_byte(19), None);
        // to_byte is the exact inverse for both custom-blender modes.
        assert_eq!(BlendMode::LinearDodge.to_byte(), 17);
        assert_eq!(BlendMode::LinearBurn.to_byte(), 18);
    }

    #[test]
    fn wire_sub_enums_reject_unknown_bytes() {
        assert_eq!(StrokePosition::from_byte(2), Some(StrokePosition::Outside));
        assert_eq!(StrokePosition::from_byte(3), None);
        assert_eq!(EffectKind::from_byte(4), Some(EffectKind::BackgroundBlur));
        assert_eq!(EffectKind::from_byte(5), Some(EffectKind::Program));
        assert_eq!(EffectKind::from_byte(6), None);
        assert_eq!(EndpointKind::from_byte(2), Some(EndpointKind::Circle));
        assert_eq!(EndpointKind::from_byte(3), Some(EndpointKind::Round));
        assert_eq!(EndpointKind::from_byte(4), None);
        assert_eq!(VertexType::from_byte(3), Some(VertexType::Disconnected));
        assert_eq!(VertexType::from_byte(4), None);
        assert_eq!(FillRule::from_byte(1), Some(FillRule::EvenOdd));
        assert_eq!(FillRule::from_byte(2), None);
        assert_eq!(ImageFit::from_byte(2), Some(ImageFit::Cover));
        assert_eq!(ImageFit::from_byte(3), Some(ImageFit::Crop));
        assert_eq!(ImageFit::from_byte(4), Some(ImageFit::Tile));
        assert_eq!(ImageFit::from_byte(5), None);
        // Round-trip every fit byte through to_byte for the two new variants.
        assert_eq!(ImageFit::Crop.to_byte(), 3);
        assert_eq!(ImageFit::Tile.to_byte(), 4);
    }
}
