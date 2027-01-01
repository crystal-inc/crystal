/// A world-space parallelogram: x/y top-left, w/h SIDE LENGTHS, rotation and
/// shear in radians.
///
/// The shear tilts the Y axis off perpendicular exactly as `Shape::skew` does
/// for the body, so an outline follows a sheared node instead of boxing it: a
/// multi-selection resize turns a member sitting at an angle into a
/// parallelogram, and a rotation-only outline would sit off its corners.
///
/// Only the selection record outlines a NODE with a shear on the wire. A
/// marquee is axis-aligned by construction and the remote-selection record has
/// no `skew` field, so those default to `0.0`: the exact identity, which
/// leaves their corners bit-for-bit what they were. Two chrome kinds are not
/// boxes at all: the hover outline is a contour (see `ChromeContourVertex`) and
/// a label is a placement (see `ChromeLabel`).
#[derive(Clone, Debug, Default, PartialEq)]
#[cfg_attr(feature = "blood", repr(C))]
pub struct ChromeBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
    pub skew: f32,
}

/// One vertex of a chrome CONTOUR: a world-space anchor plus the ABSOLUTE world
/// endpoints of its two bezier handles.
///
/// The producer has already carried them through the element's complete
/// effective world affine, so this side only projects. A handle that is absent
/// leaves its endpoint fields unread and its flag clear; the drawing code
/// substitutes the anchor, which is the degenerate cubic the engine's own
/// contour walk uses for the same case.
///
/// `starts_sub_path` marks the first vertex of each ring. A shape with a hole
/// is two rings, and a flat list that lost the boundary would draw a line
/// joining them. Every ring is drawn CLOSED, and no "closed" flag says
/// otherwise: the hit test closes an open subpath implicitly, so the closing
/// edge really bounds the region one click takes, at the cost, on an open
/// path, of a short stretch of outline with no stroke painted under it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
#[cfg_attr(feature = "blood", repr(C))]
pub struct ChromeContourVertex {
    pub ax: f32,
    pub ay: f32,
    pub in_x: f32,
    pub in_y: f32,
    pub out_x: f32,
    pub out_y: f32,
    pub has_in: bool,
    pub has_out: bool,
    pub starts_sub_path: bool,
}

/// One selected node's chrome: its bounding box plus the decorations the chrome
/// pass should draw for it (handles, drop-target highlight, component tint).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeSelection {
    pub contour: Vec<ChromeContourVertex>,
    pub bbox: ChromeBox,
    pub uses_component_accent: bool,
    pub is_primary: bool,
    pub show_handles: bool,
    pub is_drop_target: bool,
    /// Which of the 8 transform handles are active (bitmask, encoder-defined).
    pub handle_mask: u8,
}

/// A snap guide line. `axis` 0 = vertical line at world x = `value`; 1 =
/// horizontal line at world y = `value`.
#[derive(Clone, Debug, PartialEq)]
pub struct SnapLine {
    pub axis: u8,
    pub value: f32,
    pub from: f32,
    pub to: f32,
    pub contacts: Vec<(f32, f32)>,
}

/// Where a label sits along the tangent it reads along: at the anchor, centred
/// on it, or ending at it. The producer picks this together with the edge, so
/// "the name starts at the corner" and "the badge is centred under the box" are
/// the same statement said twice with a different value.
///
/// An unknown byte on the wire decodes to `Start` rather than being rejected:
/// an alignment nobody here knows is still a label somebody wants to read.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ChromeLabelAlign {
    #[default]
    Start,
    Center,
    End,
}

/// A text label hanging off an edge: a container name (frame/section/
/// component-set), a measurement number, or the selection size badge.
///
/// It is a resolved PLACEMENT rather than a box, and that is the point. While
/// it was a box, TypeScript chose one corner of it to hit-test and lay out
/// against, and this side independently chose another to paint from: two
/// choices of the same thing, agreeing only while nothing was turned. A rotated
/// frame's name was therefore drawn in one place and clickable in another.
///
/// So the producer resolves the placement once and ships the answer: the world
/// point ON the edge the label hangs off, the direction the text reads along
/// (already turned so text is never upside down), the direction that points
/// AWAY from the box, and how far off the edge to sit. This side projects the
/// anchor, keeps the directions, applies the gap, and paints. It picks no edge,
/// corner or side of its own, so there is nothing left for the two sides to
/// disagree about.
///
/// `gap_px` and `font_size` are CSS pixels and stay that size at every zoom.
/// They scale with `dpr` and never with the canvas scale.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeLabel {
    /// World point on the edge the label hangs off. The gap is NOT applied yet.
    pub anchor_x: f32,
    pub anchor_y: f32,
    /// World-space unit vector: the direction the text reads along.
    pub tangent_x: f32,
    pub tangent_y: f32,
    /// World-space unit vector perpendicular to the tangent, pointing AWAY from
    /// the box the label is attached to.
    pub normal_x: f32,
    pub normal_y: f32,
    /// Clearance in CSS px between the edge and the nearest side of the painted
    /// label. Canvas zoom must never scale it.
    pub gap_px: f32,
    /// Glyph size in CSS px.
    pub font_size: f32,
    /// The GLYPH colour, straight-alpha `0xRRGGBBAA`.
    pub color: u32,
    pub align: ChromeLabelAlign,
    pub text: String,
    /// The producer has already checked the available edge width.
    pub fit_based_visibility: bool,
    /// Draw the glyphs inside a bordered tag (a section's name). `None`: plain
    /// glyphs. The producer sizes the tag, so the click quad it hit-tests and
    /// the tag painted here are one size.
    pub pill: Option<ChromeLabelPill>,
}

/// A label's tag: fill and hairline border colours (straight-alpha
/// `0xRRGGBBAA`), the inset from the glyphs to its edge and its corner radius,
/// all in CSS px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChromeLabelPill {
    pub background: u32,
    pub border: u32,
    pub pad_x: f32,
    pub pad_y: f32,
    pub radius: f32,
}

/// A remote collaborator's cursor (world position + their color + name).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeCursor {
    pub x: f32,
    pub y: f32,
    pub color: u32,
    pub name: String,
}

/// The corner-radius drag handles for the single eligible selected node: its
/// world box (x/y top-left, w/h, rotation/skew in radians) plus the four effective
/// corner radii (TL/TR/BR/BL). PURE WORLD: the chrome pass applies the screen-px
/// 16px inset floor + the 3.5px circle + the 1px stroke render-side (constant-px).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeCornerHandles {
    pub bbox: ChromeBox,
    /// Effective corner radii in world units, TL/TR/BR/BL order.
    pub radii: [f32; 4],
}

/// One path-edit overlay vertex: the anchor + the two optional bezier control-
/// handle ENDPOINTS, all in PURE WORLD space. TS applies the local→world affine
/// (the bug-fix locus) so the handles ride the wire as absolute world points, NOT
/// offsets: the chrome pass just projects. A FLAT list across all subpaths (the
/// overlay draws independent per-vertex squares + handle stubs; no inter-vertex or
/// curve lines, so subpath boundaries don't matter for the overlay).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromePathVertex {
    /// Anchor world point.
    pub ax: f32,
    pub ay: f32,
    /// In-handle world endpoint (only meaningful when `has_in`).
    pub in_x: f32,
    pub in_y: f32,
    /// Out-handle world endpoint (only meaningful when `has_out`).
    pub out_x: f32,
    pub out_y: f32,
    pub has_in: bool,
    pub has_out: bool,
}

/// One live-measurement dimension line (7c.2): a world segment between the
/// dragged box's edge and its nearest neighbor / parent edge, with short
/// perpendicular end-ticks. PURE WORLD endpoints: the chrome pass projects with
/// the SAME `world_to_device` as everything else, then strokes red + draws the
/// constant-px ticks where `start_tick` / `end_tick` are set. The distance NUMBER
/// rides the existing label path (red label anchored at the segment midpoint), not
/// this record.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeMeasureLine {
    pub x1: f32,
    pub y1: f32,
    pub x2: f32,
    pub y2: f32,
    pub start_tick: bool,
    pub end_tick: bool,
    /// Equal-spacing affordance (7c.3): when set, the chrome pass draws a small
    /// `=` marker at the segment midpoint (the "distribute evenly" cue).
    pub equal_mark: bool,
}

/// One remote collaborator's selection box (7f.3): a rotated world box drawn in
/// THAT user's color. Distinct from the local `ChromeSelection` (which derives its
/// color from flags + theme and carries handles): a remote peer's selection is a
/// plain colored outline with no handles, so it rides its own per-record-color
/// wire path and never disturbs the local-selection draw.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeRemoteSelection {
    pub bbox: ChromeBox,
    /// The remote user's color (RGBA straight-alpha, `0xRRGGBBAA`).
    pub color: u32,
}

/// One pen-creation affordance (9b.12), all coords PURE WORLD, drawn in the
/// selection color by the chrome pass. THREE shapes ride this one record,
/// discriminated by flags:
/// - `is_rubber_band`: a line from the last placed vertex `(x1,y1)` to the live
///   cursor `(x2,y2)` (the transient rubber-band segment).
/// - `is_hint`: a ring at `(x1,y1)` (the cursor-proximity "vertex here" hint);
///   `x2`/`y2` unused.
/// - `is_hint` + `is_connect`: additionally an amber `×` close-path cross at
///   `(x1,y1)`.
///
/// The pen's vertex squares + bezier handles are NOT pen guides. They ride the
/// `path_vertices` records (same shapes as path-edit), so this record covers only
/// the rubber-band + hint/connect affordances.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromePenGuide {
    pub x1: f32,
    pub y1: f32,
    pub x2: f32,
    pub y2: f32,
    pub is_rubber_band: bool,
    pub is_hint: bool,
    pub is_connect: bool,
}

/// One layout-grid overlay band (L2b): an axis-aligned WORLD-space band rect
/// (x/y top-left, w/h) filled with the grid's own color. The editor sends none
/// while layout grids are unfinished. The chrome pass fills each rect at `world_to_device` (zoom-crisp, scales with content). No
/// blob content. `w`/`h` are sanitized to `>= 0` at decode (the same
/// wire-boundary guard the boxes get).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeLayoutGrid {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    /// The grid's fill color (RGBA straight-alpha, `0xRRGGBBAA`: usually low alpha).
    pub color: u32,
}

/// World-space geometry. Quads use all four corners; linear marks use the first
/// two segment endpoints (repeated in the spare points). Handles are centred at
/// their segment midpoint; their visual size is CSS pixels, independent of zoom.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChromeAutoLayoutMarkKind {
    ContentDash,
    GapBand,
    GapHandle,
    PaddingHandle,
    InsertionSlot,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChromeAutoLayoutMark {
    pub points: [(f32, f32); 4],
    pub color: u32,
    pub kind: ChromeAutoLayoutMarkKind,
    pub emphasized: bool,
}

/// The full decoded chrome snapshot for one frame. `Default` is empty chrome
/// (nothing to draw): the cleared state when an empty/zero-len push arrives.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChromeState {
    pub animations: Vec<crate::render::animations::player::AnimationInstance>,
    /// Ephemeral screen presentation, never applied to shape geometry or exports.
    pub scene_reveals: Vec<ChromeSceneReveal>,
    pub frame_growth: crate::render::animations::frame_growth::FrameGrowthSnapshot,
    pub selection: Vec<ChromeSelection>,
    pub snap_lines: Vec<SnapLine>,
    /// Marquee selection rectangle (axis-aligned, rotation 0). `None` = no marquee.
    pub marquee: Option<ChromeBox>,
    /// The hover outline's CONTOUR, in world space. Empty = nothing hovered.
    ///
    /// A contour rather than a box because hover promises "this is what one
    /// click will select", and a click lands on the shape as drawn. An element
    /// the hit test has no contour for (text, a slice, a group, an instance)
    /// arrives here as the four corners of its box, so this is the one shape to
    /// draw rather than a box and a list of exceptions.
    pub hover: Vec<ChromeContourVertex>,
    /// Whether the local hover uses the transported component-family accent.
    pub hover_uses_component_accent: bool,
    pub labels: Vec<ChromeLabel>,
    pub cursors: Vec<ChromeCursor>,
    /// Corner-radius drag handles for the single eligible node. Empty when no
    /// single node with a `cornerRadius` component is selected (the TS gating).
    pub corner_handles: Vec<ChromeCornerHandles>,
    /// Path-edit overlay vertices for the single node being path-edited. Empty
    /// when nothing is being edited (the TS `getEditingPathId()` gating).
    pub path_vertices: Vec<ChromePathVertex>,
    /// Live-measurement dimension lines (7c.2). Empty when not dragging / no
    /// neighbor within reach (the TS `computeMeasurements` gating).
    pub measure_lines: Vec<ChromeMeasureLine>,
    /// Remote collaborators' selection boxes (7f.3), each in that user's color.
    /// Empty until multiplayer is live (no remote presences).
    pub remote_selections: Vec<ChromeRemoteSelection>,
    /// Pen-creation affordances (9b.12): the rubber-band segment + vertex hint
    /// ring / connect cross for the active pen gesture. Empty when not drawing.
    pub pen_guides: Vec<ChromePenGuide>,
    /// Layout-grid overlay bands (L2b): the column/row/grid overlay rects for
    /// EVERY frame carrying a visible layout grid (not just the selection:
    /// mainstream-tool parity). Empty when no frame has a grid.
    pub layout_grids: Vec<ChromeLayoutGrid>,
    /// Persistent dashed wrappers for Component Sets with at least two variants.
    pub component_set_outlines: Vec<ChromeBox>,
    pub auto_layout_marks: Vec<ChromeAutoLayoutMark>,
    /// Theme selection accent color (RGBA), straight from the header.
    pub selection_color: u32,
    /// Component-family selection accent color (RGBA), straight from the header.
    pub component_selection_color: u32,
    /// Active theme byte (`CHROME_THEME_LIGHT` / `CHROME_THEME_DARK`).
    pub theme: u8,
}

/// The current chrome, handed out without a copy. A change leaves what was
/// handed out before as it was.
#[derive(Default)]
pub(crate) struct SharedChrome(std::sync::Arc<ChromeState>);

impl SharedChrome {
    pub(crate) fn share(&self) -> std::sync::Arc<ChromeState> {
        std::sync::Arc::clone(&self.0)
    }
}

impl std::ops::Deref for SharedChrome {
    type Target = ChromeState;

    fn deref(&self) -> &ChromeState {
        &self.0
    }
}

impl std::ops::DerefMut for SharedChrome {
    fn deref_mut(&mut self) -> &mut ChromeState {
        std::sync::Arc::make_mut(&mut self.0)
    }
}

impl From<ChromeState> for SharedChrome {
    fn from(chrome: ChromeState) -> Self {
        Self(std::sync::Arc::new(chrome))
    }
}

/// Screen-only local height and opacity for one subtree; canonical geometry is unchanged.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeSceneReveal {
    pub id: u32,
    pub clip: f32,
    pub opacity: f32,
}
