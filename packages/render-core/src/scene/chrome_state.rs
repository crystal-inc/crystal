// Rust chrome mirror: a Skia-free POJO snapshot of the editor chrome (selection
// boxes + handles, snap guides, marquee, hover outline, container labels, remote
// cursors), decoded from the dedicated per-frame chrome wire channel. The 7a.3
// chrome pass draws this; render-core never mutates it.
//
// The chrome channel is a SEPARATE buffer from the scene delta (no `sectionBit`,
// not a node section). It is pushed each frame the chrome changes and is sized
// O(selection), not O(scene). All coords are WORLD-space — the chrome pass
// projects to screen at draw time.
//
// WIRE ORDER (the encoder/decoder contract, mirrored from delta-v2.json's
// chromeLayout `_comment`): chromeHeader, then `selectionCount` selectionRecords,
// `snapLineCount` snapLineRecords, marqueeRect IF `flags.hasMarquee`, hoverRect
// IF `flags.hasHover`, `labelCount` labelRecords, `cursorCount` cursorRecords,
// `cornerHandleCount` cornerHandleRecords, `pathVertexCount` pathVertexRecords,
// `measureLineCount` measureLineRecords, `remoteSelectionCount`
// remoteSelectionRecords, `penGuideCount` penGuideRecords, `layoutGridCount`
// layoutGridRecords, then ONE trailing UTF-8 blob holding each label's text then
// each cursor's name in record order (each slice = its `textByteLen` /
// `nameByteLen`). Corner-handle, path-vertex, measure-line, remote-selection,
// pen-guide, and layout-grid records carry NO blob content (they precede the
// blob; layout grids are APPENDED last, so every earlier position is unchanged).
//
// Decode is fail-fast: any out-of-bounds read returns `DeltaError::Truncated`
// (the same bounds-checked `Cursor` the scene delta reader uses). Invalid UTF-8
// in the trailing blob is also `Truncated` (a malformed buffer, not a panic).

use crate::delta::generated_layout_v2::{
    CHROME_CORNER_HANDLE_OFFSET_H, CHROME_CORNER_HANDLE_OFFSET_R0, CHROME_CORNER_HANDLE_OFFSET_R1,
    CHROME_CORNER_HANDLE_OFFSET_R2, CHROME_CORNER_HANDLE_OFFSET_R3,
    CHROME_CORNER_HANDLE_OFFSET_ROTATION, CHROME_CORNER_HANDLE_OFFSET_W,
    CHROME_CORNER_HANDLE_OFFSET_X, CHROME_CORNER_HANDLE_OFFSET_Y, CHROME_CORNER_HANDLE_RECORD_SIZE,
    CHROME_CURSOR_OFFSET_COLOR, CHROME_CURSOR_OFFSET_NAMEBYTELEN, CHROME_CURSOR_OFFSET_X,
    CHROME_CURSOR_OFFSET_Y, CHROME_CURSOR_RECORD_SIZE, CHROME_HEADER_FLAG_HAS_HOVER,
    CHROME_HEADER_FLAG_HAS_MARQUEE, CHROME_HEADER_OFFSET_CORNERHANDLECOUNT,
    CHROME_HEADER_OFFSET_CURSORCOUNT, CHROME_HEADER_OFFSET_FLAGS,
    CHROME_HEADER_OFFSET_LABELCOUNT, CHROME_HEADER_OFFSET_PATHVERTEXCOUNT,
    CHROME_HEADER_OFFSET_PENGUIDECOUNT, CHROME_HEADER_OFFSET_PRIMARYCOLOR,
    CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT,
    CHROME_HEADER_OFFSET_SELECTIONCOLOR, CHROME_HEADER_OFFSET_SELECTIONCOUNT,
    CHROME_HEADER_OFFSET_SNAPLINECOUNT, CHROME_HEADER_OFFSET_THEME, CHROME_HEADER_SIZE,
    CHROME_REMOTE_SELECTION_OFFSET_COLOR, CHROME_REMOTE_SELECTION_OFFSET_H,
    CHROME_REMOTE_SELECTION_OFFSET_ROTATION, CHROME_REMOTE_SELECTION_OFFSET_W,
    CHROME_REMOTE_SELECTION_OFFSET_X, CHROME_REMOTE_SELECTION_OFFSET_Y,
    CHROME_REMOTE_SELECTION_RECORD_SIZE,
    CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT, CHROME_LAYOUT_GRID_OFFSET_COLOR,
    CHROME_LAYOUT_GRID_OFFSET_H, CHROME_LAYOUT_GRID_OFFSET_W, CHROME_LAYOUT_GRID_OFFSET_X,
    CHROME_LAYOUT_GRID_OFFSET_Y, CHROME_LAYOUT_GRID_RECORD_SIZE,
    CHROME_HOVER_OFFSET_H, CHROME_HOVER_OFFSET_ROTATION, CHROME_HOVER_OFFSET_W,
    CHROME_HEADER_OFFSET_MEASURELINECOUNT, CHROME_MEASURE_LINE_FLAG_END_TICK,
    CHROME_MEASURE_LINE_FLAG_EQUAL_MARK, CHROME_MEASURE_LINE_FLAG_START_TICK,
    CHROME_MEASURE_LINE_OFFSET_FLAGS,
    CHROME_MEASURE_LINE_OFFSET_X1, CHROME_MEASURE_LINE_OFFSET_X2, CHROME_MEASURE_LINE_OFFSET_Y1,
    CHROME_MEASURE_LINE_OFFSET_Y2, CHROME_MEASURE_LINE_RECORD_SIZE,
    CHROME_HOVER_OFFSET_X, CHROME_HOVER_OFFSET_Y, CHROME_HOVER_RECT_SIZE, CHROME_LABEL_FLAG_HOVERED,
    CHROME_LABEL_FLAG_SELECTED, CHROME_LABEL_OFFSET_COLOR, CHROME_LABEL_OFFSET_FLAGS,
    CHROME_LABEL_OFFSET_FONTSIZEPX, CHROME_LABEL_OFFSET_H, CHROME_LABEL_OFFSET_ROTATION,
    CHROME_LABEL_OFFSET_TEXTBYTELEN, CHROME_LABEL_OFFSET_W, CHROME_LABEL_OFFSET_X,
    CHROME_LABEL_OFFSET_Y, CHROME_LABEL_RECORD_SIZE, CHROME_MARQUEE_OFFSET_H,
    CHROME_MARQUEE_OFFSET_W, CHROME_MARQUEE_OFFSET_X, CHROME_MARQUEE_OFFSET_Y,
    CHROME_MARQUEE_RECT_SIZE, CHROME_PATH_VERTEX_FLAG_HAS_IN, CHROME_PATH_VERTEX_FLAG_HAS_OUT,
    CHROME_PATH_VERTEX_OFFSET_AX, CHROME_PATH_VERTEX_OFFSET_AY, CHROME_PATH_VERTEX_OFFSET_FLAGS,
    CHROME_PATH_VERTEX_OFFSET_INX, CHROME_PATH_VERTEX_OFFSET_INY, CHROME_PATH_VERTEX_OFFSET_OUTX,
    CHROME_PATH_VERTEX_OFFSET_OUTY, CHROME_PATH_VERTEX_RECORD_SIZE,
    CHROME_PEN_GUIDE_FLAG_IS_CONNECT, CHROME_PEN_GUIDE_FLAG_IS_HINT,
    CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND, CHROME_PEN_GUIDE_OFFSET_FLAGS,
    CHROME_PEN_GUIDE_OFFSET_X1, CHROME_PEN_GUIDE_OFFSET_X2, CHROME_PEN_GUIDE_OFFSET_Y1,
    CHROME_PEN_GUIDE_OFFSET_Y2, CHROME_PEN_GUIDE_RECORD_SIZE, CHROME_SELECTION_FLAG_IS_COMPONENT,
    CHROME_SELECTION_FLAG_IS_DROP_TARGET, CHROME_SELECTION_FLAG_IS_PRIMARY,
    CHROME_SELECTION_FLAG_SHOW_HANDLES, CHROME_SELECTION_OFFSET_FLAGS,
    CHROME_SELECTION_OFFSET_H, CHROME_SELECTION_OFFSET_HANDLEMASK, CHROME_SELECTION_OFFSET_ROTATION,
    CHROME_SELECTION_OFFSET_W, CHROME_SELECTION_OFFSET_X, CHROME_SELECTION_OFFSET_Y,
    CHROME_SELECTION_RECORD_SIZE, CHROME_SNAP_LINE_OFFSET_AXIS, CHROME_SNAP_LINE_OFFSET_VALUE,
    CHROME_SNAP_LINE_RECORD_SIZE,
};

use super::apply_delta_v2::{Cursor, DeltaError};

/// A rotated world-space box (x/y top-left, w/h size, rotation in radians).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChromeBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub rotation: f32,
}

/// One selected node's chrome: its bounding box plus the decorations the chrome
/// pass should draw for it (handles, drop-target highlight, component tint).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeSelection {
    pub bbox: ChromeBox,
    pub is_component: bool,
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
}

/// A container label (frame/section/component-set name) above a node's box.
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeLabel {
    pub bbox: ChromeBox,
    pub font_size: f32,
    pub color: u32,
    pub selected: bool,
    pub hovered: bool,
    pub text: String,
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
/// world box (x/y top-left, w/h, rotation in radians) plus the four effective
/// corner radii (TL/TR/BR/BL). PURE WORLD — the chrome pass applies the screen-px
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
/// offsets — the chrome pass just projects. A FLAT list across all subpaths (the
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
/// perpendicular end-ticks. PURE WORLD endpoints — the chrome pass projects with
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
/// color from flags + theme and carries handles) — a remote peer's selection is a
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
/// - `is_rubber_band` — a line from the last placed vertex `(x1,y1)` to the live
///   cursor `(x2,y2)` (the transient rubber-band segment).
/// - `is_hint` — a ring at `(x1,y1)` (the cursor-proximity "vertex here" hint);
///   `x2`/`y2` unused.
/// - `is_hint` + `is_connect` — additionally an amber `×` close-path cross at
///   `(x1,y1)`.
///
/// The pen's vertex squares + bezier handles are NOT pen guides — they ride the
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
/// (x/y top-left, w/h) filled with the grid's own color. The TS producer
/// (`collectLayoutGridsChrome`) projected the engine's frame-local
/// `computeGridLines` bands to world by the frame's world offset (rotation NOT
/// applied — bands are axis-aligned, the v1 limitation), so the chrome pass just
/// fills each rect at `world_to_device` (zoom-crisp, scales with content). No
/// blob content — the record group is APPENDED last (after pen guides), so every
/// earlier record's byte position is unchanged. `w`/`h` are sanitized to `>= 0`
/// at decode (the same wire-boundary guard the boxes get).
#[derive(Clone, Debug, PartialEq)]
pub struct ChromeLayoutGrid {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    /// The grid's fill color (RGBA straight-alpha, `0xRRGGBBAA` — usually low alpha).
    pub color: u32,
}

/// The full decoded chrome snapshot for one frame. `Default` is empty chrome
/// (nothing to draw) — the cleared state when an empty/zero-len push arrives.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChromeState {
    pub selection: Vec<ChromeSelection>,
    pub snap_lines: Vec<SnapLine>,
    /// Marquee selection rectangle (axis-aligned, rotation 0). `None` = no marquee.
    pub marquee: Option<ChromeBox>,
    /// Hover outline box. `None` = nothing hovered.
    pub hover: Option<ChromeBox>,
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
    /// Pen-creation affordances (9b.12) — the rubber-band segment + vertex hint
    /// ring / connect cross for the active pen gesture. Empty when not drawing.
    pub pen_guides: Vec<ChromePenGuide>,
    /// Layout-grid overlay bands (L2b) — the column/row/grid overlay rects for
    /// EVERY frame carrying a visible layout grid (not just the selection —
    /// mainstream-tool parity). Empty when no frame has a grid.
    pub layout_grids: Vec<ChromeLayoutGrid>,
    /// Theme selection accent color (RGBA), straight from the header.
    pub selection_color: u32,
    /// Theme primary accent color (RGBA) — e.g. component / primary-selection tint.
    pub primary_color: u32,
    /// Active theme byte (`CHROME_THEME_LIGHT` / `CHROME_THEME_DARK`).
    pub theme: u8,
}

/// Read a 5-field rotated box at fixed offsets relative to `base`. The offsets
/// for x/y/w/h/rotation are identical across the selection / hover / label
/// records (the first five f32s), so one helper covers them; pass the record's
/// own offset consts so a future layout shuffle stays correct.
fn read_box(
    buf: &[u8],
    base: usize,
    off_x: usize,
    off_y: usize,
    off_w: usize,
    off_h: usize,
    off_rotation: usize,
) -> ChromeBox {
    ChromeBox {
        x: f32_at(buf, base + off_x),
        y: f32_at(buf, base + off_y),
        // `.max(0.0)` (P0 #16): the ONE shared decode path every `ChromeBox`
        // (selection / hover / label / corner-handles / remote-selection) goes
        // through, so sanitizing `w`/`h` HERE closes the wire boundary for all
        // of them at once, per the fix's own instruction ("one boundary, not
        // inside the drawing code"). Without it, a corrupted/fuzzed negative
        // (or NaN) `w`/`h` reaches `render/chrome.rs::draw_corner_handles`
        // unchanged: `max_radius = w.min(h) * 0.5` goes negative (or NaN), and
        // the very next line, `radii[i].clamp(0.0, max_radius)`, panics —
        // `f32::clamp` unconditionally `assert!(min <= max)`, in every build
        // profile including wasm (confirmed reproducible via the
        // `corner_handle_with_negative_*`/`_with_nan_dimensions_does_not_
        // panic` tests in `render/chrome.rs`'s own test module, which decode a
        // hand-built wire buffer through this exact function). `f32::max`
        // returns the OTHER operand when either side is NaN, so this handles
        // NaN and negative magnitude in the SAME expression. A legitimate
        // (already non-negative) box is untouched.
        w: f32_at(buf, base + off_w).max(0.0),
        h: f32_at(buf, base + off_h).max(0.0),
        rotation: f32_at(buf, base + off_rotation),
    }
}

/// Unaligned LE reads at a fixed offset within an already-bounds-checked slice.
fn f32_at(buf: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn u32_at(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn u16_at(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

/// Decode a chrome channel buffer into a `ChromeState`. Reads the header, then
/// every record in wire order, then walks the trailing UTF-8 blob assigning each
/// label's text (by `textByteLen`) then each cursor's name (by `nameByteLen`) in
/// record order. Fail-fast on any out-of-bounds read or invalid UTF-8.
pub fn decode_chrome(buf: &[u8]) -> Result<ChromeState, DeltaError> {
    if buf.len() < CHROME_HEADER_SIZE {
        return Err(DeltaError::Truncated);
    }

    // -- header ------------------------------------------------------------
    let selection_count = u16_at(buf, CHROME_HEADER_OFFSET_SELECTIONCOUNT) as usize;
    let snap_line_count = u16_at(buf, CHROME_HEADER_OFFSET_SNAPLINECOUNT) as usize;
    let label_count = u16_at(buf, CHROME_HEADER_OFFSET_LABELCOUNT) as usize;
    let cursor_count = u16_at(buf, CHROME_HEADER_OFFSET_CURSORCOUNT) as usize;
    let corner_handle_count = u16_at(buf, CHROME_HEADER_OFFSET_CORNERHANDLECOUNT) as usize;
    let path_vertex_count = u16_at(buf, CHROME_HEADER_OFFSET_PATHVERTEXCOUNT) as usize;
    let measure_line_count = u16_at(buf, CHROME_HEADER_OFFSET_MEASURELINECOUNT) as usize;
    let remote_selection_count = u16_at(buf, CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT) as usize;
    let pen_guide_count = u16_at(buf, CHROME_HEADER_OFFSET_PENGUIDECOUNT) as usize;
    let layout_grid_count = u16_at(buf, CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT) as usize;
    let flags = u16_at(buf, CHROME_HEADER_OFFSET_FLAGS);
    let theme = buf[CHROME_HEADER_OFFSET_THEME];
    let selection_color = u32_at(buf, CHROME_HEADER_OFFSET_SELECTIONCOLOR);
    let primary_color = u32_at(buf, CHROME_HEADER_OFFSET_PRIMARYCOLOR);
    let has_marquee = flags & CHROME_HEADER_FLAG_HAS_MARQUEE != 0;
    let has_hover = flags & CHROME_HEADER_FLAG_HAS_HOVER != 0;

    let mut state = ChromeState {
        selection_color,
        primary_color,
        theme,
        ..ChromeState::default()
    };

    // A bounds-checked cursor over the fixed-record region (everything before the
    // trailing blob). `take` returns the record slice or `Truncated`.
    let mut c = Cursor::new(buf, CHROME_HEADER_SIZE, buf.len());

    // Per-record byte lengths for the trailing blob, in wire order: labels first,
    // then cursors. Filled as we read each record so the blob walk below stays a
    // single linear pass.
    let mut label_byte_lens: Vec<usize> = Vec::with_capacity(label_count);
    let mut cursor_byte_lens: Vec<usize> = Vec::with_capacity(cursor_count);

    // -- selection records -------------------------------------------------
    state.selection.reserve(selection_count);
    for _ in 0..selection_count {
        let rec = c.take(CHROME_SELECTION_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_SELECTION_OFFSET_FLAGS];
        state.selection.push(ChromeSelection {
            bbox: read_box(
                rec,
                0,
                CHROME_SELECTION_OFFSET_X,
                CHROME_SELECTION_OFFSET_Y,
                CHROME_SELECTION_OFFSET_W,
                CHROME_SELECTION_OFFSET_H,
                CHROME_SELECTION_OFFSET_ROTATION,
            ),
            is_component: rec_flags & CHROME_SELECTION_FLAG_IS_COMPONENT != 0,
            is_primary: rec_flags & CHROME_SELECTION_FLAG_IS_PRIMARY != 0,
            show_handles: rec_flags & CHROME_SELECTION_FLAG_SHOW_HANDLES != 0,
            is_drop_target: rec_flags & CHROME_SELECTION_FLAG_IS_DROP_TARGET != 0,
            handle_mask: rec[CHROME_SELECTION_OFFSET_HANDLEMASK],
        });
    }

    // -- snap line records -------------------------------------------------
    state.snap_lines.reserve(snap_line_count);
    for _ in 0..snap_line_count {
        let rec = c.take(CHROME_SNAP_LINE_RECORD_SIZE)?;
        state.snap_lines.push(SnapLine {
            axis: rec[CHROME_SNAP_LINE_OFFSET_AXIS],
            value: f32_at(rec, CHROME_SNAP_LINE_OFFSET_VALUE),
        });
    }

    // -- marquee rect (gated on flag) — axis-aligned, no rotation field ----
    // The ONE `ChromeBox` NOT built via `read_box` (no rotation field to read)
    // — `.max(0.0)` on w/h repeats that helper's P0 #16 guard by hand so the
    // "one boundary" claim holds for every box kind, not five of six.
    if has_marquee {
        let rec = c.take(CHROME_MARQUEE_RECT_SIZE)?;
        state.marquee = Some(ChromeBox {
            x: f32_at(rec, CHROME_MARQUEE_OFFSET_X),
            y: f32_at(rec, CHROME_MARQUEE_OFFSET_Y),
            w: f32_at(rec, CHROME_MARQUEE_OFFSET_W).max(0.0),
            h: f32_at(rec, CHROME_MARQUEE_OFFSET_H).max(0.0),
            rotation: 0.0,
        });
    }

    // -- hover rect (gated on flag) ----------------------------------------
    if has_hover {
        let rec = c.take(CHROME_HOVER_RECT_SIZE)?;
        state.hover = Some(read_box(
            rec,
            0,
            CHROME_HOVER_OFFSET_X,
            CHROME_HOVER_OFFSET_Y,
            CHROME_HOVER_OFFSET_W,
            CHROME_HOVER_OFFSET_H,
            CHROME_HOVER_OFFSET_ROTATION,
        ));
    }

    // -- label records (text comes from the trailing blob) -----------------
    state.labels.reserve(label_count);
    for _ in 0..label_count {
        let rec = c.take(CHROME_LABEL_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_LABEL_OFFSET_FLAGS];
        let byte_len = u16_at(rec, CHROME_LABEL_OFFSET_TEXTBYTELEN) as usize;
        label_byte_lens.push(byte_len);
        state.labels.push(ChromeLabel {
            bbox: read_box(
                rec,
                0,
                CHROME_LABEL_OFFSET_X,
                CHROME_LABEL_OFFSET_Y,
                CHROME_LABEL_OFFSET_W,
                CHROME_LABEL_OFFSET_H,
                CHROME_LABEL_OFFSET_ROTATION,
            ),
            font_size: f32_at(rec, CHROME_LABEL_OFFSET_FONTSIZEPX),
            color: u32_at(rec, CHROME_LABEL_OFFSET_COLOR),
            selected: rec_flags & CHROME_LABEL_FLAG_SELECTED != 0,
            hovered: rec_flags & CHROME_LABEL_FLAG_HOVERED != 0,
            text: String::new(), // filled from the blob below
        });
    }

    // -- cursor records (name comes from the trailing blob) ----------------
    state.cursors.reserve(cursor_count);
    for _ in 0..cursor_count {
        let rec = c.take(CHROME_CURSOR_RECORD_SIZE)?;
        let byte_len = u16_at(rec, CHROME_CURSOR_OFFSET_NAMEBYTELEN) as usize;
        cursor_byte_lens.push(byte_len);
        state.cursors.push(ChromeCursor {
            x: f32_at(rec, CHROME_CURSOR_OFFSET_X),
            y: f32_at(rec, CHROME_CURSOR_OFFSET_Y),
            color: u32_at(rec, CHROME_CURSOR_OFFSET_COLOR),
            name: String::new(), // filled from the blob below
        });
    }

    // -- corner-handle records (no blob content; sit before the blob) ------
    state.corner_handles.reserve(corner_handle_count);
    for _ in 0..corner_handle_count {
        let rec = c.take(CHROME_CORNER_HANDLE_RECORD_SIZE)?;
        state.corner_handles.push(ChromeCornerHandles {
            bbox: read_box(
                rec,
                0,
                CHROME_CORNER_HANDLE_OFFSET_X,
                CHROME_CORNER_HANDLE_OFFSET_Y,
                CHROME_CORNER_HANDLE_OFFSET_W,
                CHROME_CORNER_HANDLE_OFFSET_H,
                CHROME_CORNER_HANDLE_OFFSET_ROTATION,
            ),
            radii: [
                f32_at(rec, CHROME_CORNER_HANDLE_OFFSET_R0),
                f32_at(rec, CHROME_CORNER_HANDLE_OFFSET_R1),
                f32_at(rec, CHROME_CORNER_HANDLE_OFFSET_R2),
                f32_at(rec, CHROME_CORNER_HANDLE_OFFSET_R3),
            ],
        });
    }

    // -- path-vertex records (no blob content; after corner handles, before blob)
    state.path_vertices.reserve(path_vertex_count);
    for _ in 0..path_vertex_count {
        let rec = c.take(CHROME_PATH_VERTEX_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_PATH_VERTEX_OFFSET_FLAGS];
        state.path_vertices.push(ChromePathVertex {
            ax: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_AX),
            ay: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_AY),
            in_x: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_INX),
            in_y: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_INY),
            out_x: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_OUTX),
            out_y: f32_at(rec, CHROME_PATH_VERTEX_OFFSET_OUTY),
            has_in: rec_flags & CHROME_PATH_VERTEX_FLAG_HAS_IN != 0,
            has_out: rec_flags & CHROME_PATH_VERTEX_FLAG_HAS_OUT != 0,
        });
    }

    // -- measure-line records (no blob content; after path vertices, before blob)
    state.measure_lines.reserve(measure_line_count);
    for _ in 0..measure_line_count {
        let rec = c.take(CHROME_MEASURE_LINE_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_MEASURE_LINE_OFFSET_FLAGS];
        state.measure_lines.push(ChromeMeasureLine {
            x1: f32_at(rec, CHROME_MEASURE_LINE_OFFSET_X1),
            y1: f32_at(rec, CHROME_MEASURE_LINE_OFFSET_Y1),
            x2: f32_at(rec, CHROME_MEASURE_LINE_OFFSET_X2),
            y2: f32_at(rec, CHROME_MEASURE_LINE_OFFSET_Y2),
            start_tick: rec_flags & CHROME_MEASURE_LINE_FLAG_START_TICK != 0,
            end_tick: rec_flags & CHROME_MEASURE_LINE_FLAG_END_TICK != 0,
            equal_mark: rec_flags & CHROME_MEASURE_LINE_FLAG_EQUAL_MARK != 0,
        });
    }

    // -- remote-selection records (no blob content; after measure lines, before blob)
    state.remote_selections.reserve(remote_selection_count);
    for _ in 0..remote_selection_count {
        let rec = c.take(CHROME_REMOTE_SELECTION_RECORD_SIZE)?;
        state.remote_selections.push(ChromeRemoteSelection {
            bbox: read_box(
                rec,
                0,
                CHROME_REMOTE_SELECTION_OFFSET_X,
                CHROME_REMOTE_SELECTION_OFFSET_Y,
                CHROME_REMOTE_SELECTION_OFFSET_W,
                CHROME_REMOTE_SELECTION_OFFSET_H,
                CHROME_REMOTE_SELECTION_OFFSET_ROTATION,
            ),
            color: u32_at(rec, CHROME_REMOTE_SELECTION_OFFSET_COLOR),
        });
    }

    // -- pen-guide records (no blob content; after remote selections, before blob)
    state.pen_guides.reserve(pen_guide_count);
    for _ in 0..pen_guide_count {
        let rec = c.take(CHROME_PEN_GUIDE_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_PEN_GUIDE_OFFSET_FLAGS];
        state.pen_guides.push(ChromePenGuide {
            x1: f32_at(rec, CHROME_PEN_GUIDE_OFFSET_X1),
            y1: f32_at(rec, CHROME_PEN_GUIDE_OFFSET_Y1),
            x2: f32_at(rec, CHROME_PEN_GUIDE_OFFSET_X2),
            y2: f32_at(rec, CHROME_PEN_GUIDE_OFFSET_Y2),
            is_rubber_band: rec_flags & CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND != 0,
            is_hint: rec_flags & CHROME_PEN_GUIDE_FLAG_IS_HINT != 0,
            is_connect: rec_flags & CHROME_PEN_GUIDE_FLAG_IS_CONNECT != 0,
        });
    }

    // -- layout-grid records (no blob content; APPENDED after pen guides, before
    //    the blob — the last no-blob record group) --
    state.layout_grids.reserve(layout_grid_count);
    for _ in 0..layout_grid_count {
        let rec = c.take(CHROME_LAYOUT_GRID_RECORD_SIZE)?;
        state.layout_grids.push(ChromeLayoutGrid {
            x: f32_at(rec, CHROME_LAYOUT_GRID_OFFSET_X),
            y: f32_at(rec, CHROME_LAYOUT_GRID_OFFSET_Y),
            // `.max(0.0)` mirrors `read_box`'s P0 #16 wire-boundary guard: a
            // corrupted/fuzzed negative or NaN band dimension is sanitized HERE
            // so the draw path (a plain rect fill) can never receive one.
            w: f32_at(rec, CHROME_LAYOUT_GRID_OFFSET_W).max(0.0),
            h: f32_at(rec, CHROME_LAYOUT_GRID_OFFSET_H).max(0.0),
            color: u32_at(rec, CHROME_LAYOUT_GRID_OFFSET_COLOR),
        });
    }

    // -- trailing UTF-8 blob: label texts then cursor names, in record order
    for (label, len) in state.labels.iter_mut().zip(label_byte_lens) {
        label.text = take_blob_str(&mut c, len)?;
    }
    for (cursor, len) in state.cursors.iter_mut().zip(cursor_byte_lens) {
        cursor.name = take_blob_str(&mut c, len)?;
    }

    Ok(state)
}

/// Slice the next `len` bytes off the cursor as a `String`. Invalid UTF-8 in the
/// blob is a malformed buffer → `Truncated` (fail-fast, never a panic).
fn take_blob_str(c: &mut Cursor, len: usize) -> Result<String, DeltaError> {
    let slice = c.take(len)?;
    std::str::from_utf8(slice)
        .map(str::to_owned)
        .map_err(|_| DeltaError::Truncated)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Hand-build a chrome buffer with: 1 selection (component + primary +
    /// handles, handle_mask 0xFF), 1 snap line (axis 1), a marquee, 1 label
    /// "Frame 1" (selected), 1 cursor "Ann", then the trailing blob. This is the
    /// load-bearing decoder test — it pins the reader to the wire layout.
    fn build_chrome_buffer() -> Vec<u8> {
        let mut buf = vec![0u8; CHROME_HEADER_SIZE];

        // Header counts + flags + theme + colors.
        buf[CHROME_HEADER_OFFSET_SELECTIONCOUNT..CHROME_HEADER_OFFSET_SELECTIONCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_SNAPLINECOUNT..CHROME_HEADER_OFFSET_SNAPLINECOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_LABELCOUNT..CHROME_HEADER_OFFSET_LABELCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_CURSORCOUNT..CHROME_HEADER_OFFSET_CURSORCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_CORNERHANDLECOUNT..CHROME_HEADER_OFFSET_CORNERHANDLECOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_PATHVERTEXCOUNT..CHROME_HEADER_OFFSET_PATHVERTEXCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_MEASURELINECOUNT..CHROME_HEADER_OFFSET_MEASURELINECOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT..CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_PENGUIDECOUNT..CHROME_HEADER_OFFSET_PENGUIDECOUNT + 2]
            .copy_from_slice(&2u16.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT..CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT + 2]
            .copy_from_slice(&2u16.to_le_bytes());
        // hasMarquee set; hasHover clear.
        buf[CHROME_HEADER_OFFSET_FLAGS..CHROME_HEADER_OFFSET_FLAGS + 2]
            .copy_from_slice(&CHROME_HEADER_FLAG_HAS_MARQUEE.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_THEME] = 1; // dark
        buf[CHROME_HEADER_OFFSET_SELECTIONCOLOR..CHROME_HEADER_OFFSET_SELECTIONCOLOR + 4]
            .copy_from_slice(&0x0D99FFFFu32.to_le_bytes());
        buf[CHROME_HEADER_OFFSET_PRIMARYCOLOR..CHROME_HEADER_OFFSET_PRIMARYCOLOR + 4]
            .copy_from_slice(&0x7B61FFFFu32.to_le_bytes());

        // Selection record.
        let mut sel = vec![0u8; CHROME_SELECTION_RECORD_SIZE];
        sel[CHROME_SELECTION_OFFSET_X..CHROME_SELECTION_OFFSET_X + 4]
            .copy_from_slice(&10.0f32.to_le_bytes());
        sel[CHROME_SELECTION_OFFSET_Y..CHROME_SELECTION_OFFSET_Y + 4]
            .copy_from_slice(&20.0f32.to_le_bytes());
        sel[CHROME_SELECTION_OFFSET_W..CHROME_SELECTION_OFFSET_W + 4]
            .copy_from_slice(&100.0f32.to_le_bytes());
        sel[CHROME_SELECTION_OFFSET_H..CHROME_SELECTION_OFFSET_H + 4]
            .copy_from_slice(&50.0f32.to_le_bytes());
        sel[CHROME_SELECTION_OFFSET_ROTATION..CHROME_SELECTION_OFFSET_ROTATION + 4]
            .copy_from_slice(&0.5f32.to_le_bytes());
        sel[CHROME_SELECTION_OFFSET_FLAGS] = CHROME_SELECTION_FLAG_IS_COMPONENT
            | CHROME_SELECTION_FLAG_IS_PRIMARY
            | CHROME_SELECTION_FLAG_SHOW_HANDLES;
        sel[CHROME_SELECTION_OFFSET_HANDLEMASK] = 0xFF;
        buf.extend_from_slice(&sel);

        // Snap line record (axis 1 = horizontal, value 42.0).
        let mut snap = vec![0u8; CHROME_SNAP_LINE_RECORD_SIZE];
        snap[CHROME_SNAP_LINE_OFFSET_AXIS] = 1;
        snap[CHROME_SNAP_LINE_OFFSET_VALUE..CHROME_SNAP_LINE_OFFSET_VALUE + 4]
            .copy_from_slice(&42.0f32.to_le_bytes());
        buf.extend_from_slice(&snap);

        // Marquee rect.
        let mut marquee = vec![0u8; CHROME_MARQUEE_RECT_SIZE];
        marquee[CHROME_MARQUEE_OFFSET_X..CHROME_MARQUEE_OFFSET_X + 4]
            .copy_from_slice(&5.0f32.to_le_bytes());
        marquee[CHROME_MARQUEE_OFFSET_Y..CHROME_MARQUEE_OFFSET_Y + 4]
            .copy_from_slice(&6.0f32.to_le_bytes());
        marquee[CHROME_MARQUEE_OFFSET_W..CHROME_MARQUEE_OFFSET_W + 4]
            .copy_from_slice(&7.0f32.to_le_bytes());
        marquee[CHROME_MARQUEE_OFFSET_H..CHROME_MARQUEE_OFFSET_H + 4]
            .copy_from_slice(&8.0f32.to_le_bytes());
        buf.extend_from_slice(&marquee);

        // (no hover — flag clear)

        // Label record "Frame 1" (selected, not hovered).
        let label_text = "Frame 1";
        let mut label = vec![0u8; CHROME_LABEL_RECORD_SIZE];
        label[CHROME_LABEL_OFFSET_X..CHROME_LABEL_OFFSET_X + 4]
            .copy_from_slice(&1.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_Y..CHROME_LABEL_OFFSET_Y + 4]
            .copy_from_slice(&2.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_W..CHROME_LABEL_OFFSET_W + 4]
            .copy_from_slice(&3.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_H..CHROME_LABEL_OFFSET_H + 4]
            .copy_from_slice(&4.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_ROTATION..CHROME_LABEL_OFFSET_ROTATION + 4]
            .copy_from_slice(&0.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_FONTSIZEPX..CHROME_LABEL_OFFSET_FONTSIZEPX + 4]
            .copy_from_slice(&11.0f32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_COLOR..CHROME_LABEL_OFFSET_COLOR + 4]
            .copy_from_slice(&0xFFFFFFFFu32.to_le_bytes());
        label[CHROME_LABEL_OFFSET_FLAGS] = CHROME_LABEL_FLAG_SELECTED;
        label[CHROME_LABEL_OFFSET_TEXTBYTELEN..CHROME_LABEL_OFFSET_TEXTBYTELEN + 2]
            .copy_from_slice(&(label_text.len() as u16).to_le_bytes());
        buf.extend_from_slice(&label);

        // Cursor record "Ann".
        let cursor_name = "Ann";
        let mut cursor = vec![0u8; CHROME_CURSOR_RECORD_SIZE];
        cursor[CHROME_CURSOR_OFFSET_X..CHROME_CURSOR_OFFSET_X + 4]
            .copy_from_slice(&30.0f32.to_le_bytes());
        cursor[CHROME_CURSOR_OFFSET_Y..CHROME_CURSOR_OFFSET_Y + 4]
            .copy_from_slice(&40.0f32.to_le_bytes());
        cursor[CHROME_CURSOR_OFFSET_COLOR..CHROME_CURSOR_OFFSET_COLOR + 4]
            .copy_from_slice(&0xFF00FFFFu32.to_le_bytes());
        cursor[CHROME_CURSOR_OFFSET_NAMEBYTELEN..CHROME_CURSOR_OFFSET_NAMEBYTELEN + 2]
            .copy_from_slice(&(cursor_name.len() as u16).to_le_bytes());
        buf.extend_from_slice(&cursor);

        // Corner-handle record (box 10,20 100×50 rot 0.5; radii 4/8/12/16). Sits
        // after the cursors, before the trailing blob.
        let mut corner = vec![0u8; CHROME_CORNER_HANDLE_RECORD_SIZE];
        corner[CHROME_CORNER_HANDLE_OFFSET_X..CHROME_CORNER_HANDLE_OFFSET_X + 4]
            .copy_from_slice(&10.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_Y..CHROME_CORNER_HANDLE_OFFSET_Y + 4]
            .copy_from_slice(&20.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_W..CHROME_CORNER_HANDLE_OFFSET_W + 4]
            .copy_from_slice(&100.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_H..CHROME_CORNER_HANDLE_OFFSET_H + 4]
            .copy_from_slice(&50.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_ROTATION..CHROME_CORNER_HANDLE_OFFSET_ROTATION + 4]
            .copy_from_slice(&0.5f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R0..CHROME_CORNER_HANDLE_OFFSET_R0 + 4]
            .copy_from_slice(&4.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R1..CHROME_CORNER_HANDLE_OFFSET_R1 + 4]
            .copy_from_slice(&8.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R2..CHROME_CORNER_HANDLE_OFFSET_R2 + 4]
            .copy_from_slice(&12.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R3..CHROME_CORNER_HANDLE_OFFSET_R3 + 4]
            .copy_from_slice(&16.0f32.to_le_bytes());
        buf.extend_from_slice(&corner);

        // Path-vertex record (anchor 200,210; in-handle 190,205 present; out-handle
        // absent). Sits after the corner handle, before the trailing blob.
        let mut pv = vec![0u8; CHROME_PATH_VERTEX_RECORD_SIZE];
        pv[CHROME_PATH_VERTEX_OFFSET_AX..CHROME_PATH_VERTEX_OFFSET_AX + 4]
            .copy_from_slice(&200.0f32.to_le_bytes());
        pv[CHROME_PATH_VERTEX_OFFSET_AY..CHROME_PATH_VERTEX_OFFSET_AY + 4]
            .copy_from_slice(&210.0f32.to_le_bytes());
        pv[CHROME_PATH_VERTEX_OFFSET_INX..CHROME_PATH_VERTEX_OFFSET_INX + 4]
            .copy_from_slice(&190.0f32.to_le_bytes());
        pv[CHROME_PATH_VERTEX_OFFSET_INY..CHROME_PATH_VERTEX_OFFSET_INY + 4]
            .copy_from_slice(&205.0f32.to_le_bytes());
        pv[CHROME_PATH_VERTEX_OFFSET_FLAGS] = CHROME_PATH_VERTEX_FLAG_HAS_IN;
        buf.extend_from_slice(&pv);

        // Measure-line record (segment 50,60 → 150,60; both end-ticks). Sits after
        // the path vertex, before the trailing blob.
        let mut ml = vec![0u8; CHROME_MEASURE_LINE_RECORD_SIZE];
        ml[CHROME_MEASURE_LINE_OFFSET_X1..CHROME_MEASURE_LINE_OFFSET_X1 + 4]
            .copy_from_slice(&50.0f32.to_le_bytes());
        ml[CHROME_MEASURE_LINE_OFFSET_Y1..CHROME_MEASURE_LINE_OFFSET_Y1 + 4]
            .copy_from_slice(&60.0f32.to_le_bytes());
        ml[CHROME_MEASURE_LINE_OFFSET_X2..CHROME_MEASURE_LINE_OFFSET_X2 + 4]
            .copy_from_slice(&150.0f32.to_le_bytes());
        ml[CHROME_MEASURE_LINE_OFFSET_Y2..CHROME_MEASURE_LINE_OFFSET_Y2 + 4]
            .copy_from_slice(&60.0f32.to_le_bytes());
        ml[CHROME_MEASURE_LINE_OFFSET_FLAGS] =
            CHROME_MEASURE_LINE_FLAG_START_TICK | CHROME_MEASURE_LINE_FLAG_END_TICK;
        buf.extend_from_slice(&ml);

        // Remote-selection record (box 70,80 60×40 rot 0.3; color 0x33CC88FF). Sits
        // after the measure line, before the trailing blob.
        let mut remote = vec![0u8; CHROME_REMOTE_SELECTION_RECORD_SIZE];
        remote[CHROME_REMOTE_SELECTION_OFFSET_X..CHROME_REMOTE_SELECTION_OFFSET_X + 4]
            .copy_from_slice(&70.0f32.to_le_bytes());
        remote[CHROME_REMOTE_SELECTION_OFFSET_Y..CHROME_REMOTE_SELECTION_OFFSET_Y + 4]
            .copy_from_slice(&80.0f32.to_le_bytes());
        remote[CHROME_REMOTE_SELECTION_OFFSET_W..CHROME_REMOTE_SELECTION_OFFSET_W + 4]
            .copy_from_slice(&60.0f32.to_le_bytes());
        remote[CHROME_REMOTE_SELECTION_OFFSET_H..CHROME_REMOTE_SELECTION_OFFSET_H + 4]
            .copy_from_slice(&40.0f32.to_le_bytes());
        remote[CHROME_REMOTE_SELECTION_OFFSET_ROTATION..CHROME_REMOTE_SELECTION_OFFSET_ROTATION + 4]
            .copy_from_slice(&0.3f32.to_le_bytes());
        remote[CHROME_REMOTE_SELECTION_OFFSET_COLOR..CHROME_REMOTE_SELECTION_OFFSET_COLOR + 4]
            .copy_from_slice(&0x33CC88FFu32.to_le_bytes());
        buf.extend_from_slice(&remote);

        // Pen-guide records (2): a rubber-band segment (300,310 → 330,340) and a
        // hint+connect affordance at (300,310). Sit after the remote selection,
        // before the trailing blob.
        let mut pen_rb = vec![0u8; CHROME_PEN_GUIDE_RECORD_SIZE];
        pen_rb[CHROME_PEN_GUIDE_OFFSET_X1..CHROME_PEN_GUIDE_OFFSET_X1 + 4]
            .copy_from_slice(&300.0f32.to_le_bytes());
        pen_rb[CHROME_PEN_GUIDE_OFFSET_Y1..CHROME_PEN_GUIDE_OFFSET_Y1 + 4]
            .copy_from_slice(&310.0f32.to_le_bytes());
        pen_rb[CHROME_PEN_GUIDE_OFFSET_X2..CHROME_PEN_GUIDE_OFFSET_X2 + 4]
            .copy_from_slice(&330.0f32.to_le_bytes());
        pen_rb[CHROME_PEN_GUIDE_OFFSET_Y2..CHROME_PEN_GUIDE_OFFSET_Y2 + 4]
            .copy_from_slice(&340.0f32.to_le_bytes());
        pen_rb[CHROME_PEN_GUIDE_OFFSET_FLAGS] = CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND;
        buf.extend_from_slice(&pen_rb);

        let mut pen_hint = vec![0u8; CHROME_PEN_GUIDE_RECORD_SIZE];
        pen_hint[CHROME_PEN_GUIDE_OFFSET_X1..CHROME_PEN_GUIDE_OFFSET_X1 + 4]
            .copy_from_slice(&300.0f32.to_le_bytes());
        pen_hint[CHROME_PEN_GUIDE_OFFSET_Y1..CHROME_PEN_GUIDE_OFFSET_Y1 + 4]
            .copy_from_slice(&310.0f32.to_le_bytes());
        pen_hint[CHROME_PEN_GUIDE_OFFSET_FLAGS] =
            CHROME_PEN_GUIDE_FLAG_IS_HINT | CHROME_PEN_GUIDE_FLAG_IS_CONNECT;
        buf.extend_from_slice(&pen_hint);

        // Layout-grid records (2): a column band (400,410 20×200) and a row band
        // (400,410 300×16), each in a low-alpha red. Sit after the pen guides,
        // before the trailing blob (the last no-blob record group).
        for (bx, by, bw, bh, color) in [
            (400.0f32, 410.0f32, 20.0f32, 200.0f32, 0xFF000033u32),
            (400.0f32, 410.0f32, 300.0f32, 16.0f32, 0xFF000033u32),
        ] {
            let mut grid = vec![0u8; CHROME_LAYOUT_GRID_RECORD_SIZE];
            grid[CHROME_LAYOUT_GRID_OFFSET_X..CHROME_LAYOUT_GRID_OFFSET_X + 4]
                .copy_from_slice(&bx.to_le_bytes());
            grid[CHROME_LAYOUT_GRID_OFFSET_Y..CHROME_LAYOUT_GRID_OFFSET_Y + 4]
                .copy_from_slice(&by.to_le_bytes());
            grid[CHROME_LAYOUT_GRID_OFFSET_W..CHROME_LAYOUT_GRID_OFFSET_W + 4]
                .copy_from_slice(&bw.to_le_bytes());
            grid[CHROME_LAYOUT_GRID_OFFSET_H..CHROME_LAYOUT_GRID_OFFSET_H + 4]
                .copy_from_slice(&bh.to_le_bytes());
            grid[CHROME_LAYOUT_GRID_OFFSET_COLOR..CHROME_LAYOUT_GRID_OFFSET_COLOR + 4]
                .copy_from_slice(&color.to_le_bytes());
            buf.extend_from_slice(&grid);
        }

        // Trailing blob: label texts then cursor names, in record order.
        buf.extend_from_slice(label_text.as_bytes());
        buf.extend_from_slice(cursor_name.as_bytes());

        buf
    }

    #[test]
    fn decodes_full_chrome_buffer() {
        let buf = build_chrome_buffer();
        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");

        // Header.
        assert_eq!(chrome.theme, 1);
        assert_eq!(chrome.selection_color, 0x0D99FFFF);
        assert_eq!(chrome.primary_color, 0x7B61FFFF);

        // Selection.
        assert_eq!(chrome.selection.len(), 1);
        let sel = &chrome.selection[0];
        assert_eq!(
            sel.bbox,
            ChromeBox {
                x: 10.0,
                y: 20.0,
                w: 100.0,
                h: 50.0,
                rotation: 0.5,
            }
        );
        assert!(sel.is_component);
        assert!(sel.is_primary);
        assert!(sel.show_handles);
        assert!(!sel.is_drop_target);
        assert_eq!(sel.handle_mask, 0xFF);

        // Snap line.
        assert_eq!(chrome.snap_lines.len(), 1);
        assert_eq!(chrome.snap_lines[0], SnapLine { axis: 1, value: 42.0 });

        // Marquee present (rotation forced to 0), hover absent.
        assert_eq!(
            chrome.marquee,
            Some(ChromeBox {
                x: 5.0,
                y: 6.0,
                w: 7.0,
                h: 8.0,
                rotation: 0.0,
            })
        );
        assert_eq!(chrome.hover, None);

        // Label text + flags from the blob.
        assert_eq!(chrome.labels.len(), 1);
        let label = &chrome.labels[0];
        assert_eq!(label.text, "Frame 1");
        assert_eq!(label.font_size, 11.0);
        assert_eq!(label.color, 0xFFFFFFFF);
        assert!(label.selected);
        assert!(!label.hovered);

        // Cursor name from the blob.
        assert_eq!(chrome.cursors.len(), 1);
        let cursor = &chrome.cursors[0];
        assert_eq!(cursor.name, "Ann");
        assert_eq!((cursor.x, cursor.y), (30.0, 40.0));
        assert_eq!(cursor.color, 0xFF00FFFF);

        // Corner handles: world box + the four effective radii (TL/TR/BR/BL).
        assert_eq!(chrome.corner_handles.len(), 1);
        let ch = &chrome.corner_handles[0];
        assert_eq!(
            ch.bbox,
            ChromeBox {
                x: 10.0,
                y: 20.0,
                w: 100.0,
                h: 50.0,
                rotation: 0.5,
            }
        );
        assert_eq!(ch.radii, [4.0, 8.0, 12.0, 16.0]);

        // Path vertex: anchor + in-handle present, out-handle absent.
        assert_eq!(chrome.path_vertices.len(), 1);
        let pv = &chrome.path_vertices[0];
        assert_eq!((pv.ax, pv.ay), (200.0, 210.0));
        assert_eq!((pv.in_x, pv.in_y), (190.0, 205.0));
        assert!(pv.has_in);
        assert!(!pv.has_out);

        // Measure line: world segment + both end-ticks.
        assert_eq!(chrome.measure_lines.len(), 1);
        assert_eq!(
            chrome.measure_lines[0],
            ChromeMeasureLine {
                x1: 50.0,
                y1: 60.0,
                x2: 150.0,
                y2: 60.0,
                start_tick: true,
                end_tick: true,
                equal_mark: false,
            }
        );

        // Remote selection: a colored world box in the peer's color.
        assert_eq!(chrome.remote_selections.len(), 1);
        assert_eq!(
            chrome.remote_selections[0],
            ChromeRemoteSelection {
                bbox: ChromeBox {
                    x: 70.0,
                    y: 80.0,
                    w: 60.0,
                    h: 40.0,
                    rotation: 0.3,
                },
                color: 0x33CC88FF,
            }
        );

        // Pen guides: a rubber-band segment + a hint+connect affordance.
        assert_eq!(chrome.pen_guides.len(), 2);
        assert_eq!(
            chrome.pen_guides[0],
            ChromePenGuide {
                x1: 300.0,
                y1: 310.0,
                x2: 330.0,
                y2: 340.0,
                is_rubber_band: true,
                is_hint: false,
                is_connect: false,
            }
        );
        assert_eq!(
            chrome.pen_guides[1],
            ChromePenGuide {
                x1: 300.0,
                y1: 310.0,
                x2: 0.0,
                y2: 0.0,
                is_rubber_band: false,
                is_hint: true,
                is_connect: true,
            }
        );

        // Layout-grid overlay bands: a column band + a row band, each a world rect
        // with the grid's fill color. Proves the APPENDED record group decodes at
        // the right buffer position (after the pen guides, before the blob).
        assert_eq!(chrome.layout_grids.len(), 2);
        assert_eq!(
            chrome.layout_grids[0],
            ChromeLayoutGrid { x: 400.0, y: 410.0, w: 20.0, h: 200.0, color: 0xFF000033 }
        );
        assert_eq!(
            chrome.layout_grids[1],
            ChromeLayoutGrid { x: 400.0, y: 410.0, w: 300.0, h: 16.0, color: 0xFF000033 }
        );
    }

    #[test]
    fn empty_buffer_is_truncated() {
        assert_eq!(decode_chrome(&[]), Err(DeltaError::Truncated));
        // A buffer shorter than the header fails too.
        assert_eq!(
            decode_chrome(&[0u8; CHROME_HEADER_SIZE - 1]),
            Err(DeltaError::Truncated)
        );
    }

    #[test]
    fn header_only_buffer_decodes_to_empty_chrome() {
        // A bare header with all counts 0 and no flags = valid empty chrome.
        let mut buf = vec![0u8; CHROME_HEADER_SIZE];
        buf[CHROME_HEADER_OFFSET_THEME] = 0;
        let chrome = decode_chrome(&buf).expect("header-only buffer is valid");
        assert!(chrome.selection.is_empty());
        assert!(chrome.snap_lines.is_empty());
        assert!(chrome.labels.is_empty());
        assert!(chrome.cursors.is_empty());
        assert!(chrome.corner_handles.is_empty());
        assert!(chrome.path_vertices.is_empty());
        assert!(chrome.measure_lines.is_empty());
        assert!(chrome.remote_selections.is_empty());
        assert!(chrome.pen_guides.is_empty());
        assert!(chrome.layout_grids.is_empty());
        assert_eq!(chrome.marquee, None);
        assert_eq!(chrome.hover, None);
    }

    #[test]
    fn truncated_trailing_blob_is_truncated() {
        // Chop the last blob byte → the cursor name slice runs past the end.
        let mut buf = build_chrome_buffer();
        buf.truncate(buf.len() - 1);
        assert_eq!(decode_chrome(&buf), Err(DeltaError::Truncated));
    }

    // ── P0 #16: negative/NaN box dimensions are sanitized at decode ────────

    /// A minimal buffer with exactly ONE corner-handle record (box 10,20,
    /// `w`×`h`, rotation 0), no other records, no trailing blob.
    fn build_corner_handle_only_buffer(w: f32, h: f32) -> Vec<u8> {
        let mut buf = vec![0u8; CHROME_HEADER_SIZE];
        buf[CHROME_HEADER_OFFSET_CORNERHANDLECOUNT..CHROME_HEADER_OFFSET_CORNERHANDLECOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());

        let mut corner = vec![0u8; CHROME_CORNER_HANDLE_RECORD_SIZE];
        corner[CHROME_CORNER_HANDLE_OFFSET_X..CHROME_CORNER_HANDLE_OFFSET_X + 4]
            .copy_from_slice(&10.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_Y..CHROME_CORNER_HANDLE_OFFSET_Y + 4]
            .copy_from_slice(&20.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_W..CHROME_CORNER_HANDLE_OFFSET_W + 4]
            .copy_from_slice(&w.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_H..CHROME_CORNER_HANDLE_OFFSET_H + 4]
            .copy_from_slice(&h.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R0..CHROME_CORNER_HANDLE_OFFSET_R0 + 4]
            .copy_from_slice(&4.0f32.to_le_bytes());
        buf.extend_from_slice(&corner);
        buf
    }

    #[test]
    fn decode_clamps_negative_corner_handle_dimensions_to_zero() {
        let buf = build_corner_handle_only_buffer(-100.0, -50.0);
        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");
        let bbox = &chrome.corner_handles[0].bbox;
        assert_eq!(bbox.w, 0.0, "negative w must clamp to 0.0, not pass through raw");
        assert_eq!(bbox.h, 0.0, "negative h must clamp to 0.0, not pass through raw");
    }

    #[test]
    fn decode_clamps_nan_corner_handle_dimensions_to_a_finite_value() {
        let buf = build_corner_handle_only_buffer(f32::NAN, f32::NAN);
        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");
        let bbox = &chrome.corner_handles[0].bbox;
        assert!(bbox.w.is_finite(), "NaN w must not pass through raw, got {}", bbox.w);
        assert!(bbox.h.is_finite(), "NaN h must not pass through raw, got {}", bbox.h);
    }

    #[test]
    fn decode_leaves_ordinary_corner_handle_dimensions_untouched() {
        let buf = build_corner_handle_only_buffer(100.0, 50.0);
        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");
        let bbox = &chrome.corner_handles[0].bbox;
        assert_eq!((bbox.w, bbox.h), (100.0, 50.0));
    }

    #[test]
    fn decode_clamps_negative_marquee_dimensions_to_zero() {
        // The marquee box is NOT built via `read_box` (no rotation field) — a
        // separate call site the fix must also cover.
        let mut buf = vec![0u8; CHROME_HEADER_SIZE];
        buf[CHROME_HEADER_OFFSET_FLAGS..CHROME_HEADER_OFFSET_FLAGS + 2]
            .copy_from_slice(&CHROME_HEADER_FLAG_HAS_MARQUEE.to_le_bytes());
        let mut marquee = vec![0u8; CHROME_MARQUEE_RECT_SIZE];
        marquee[CHROME_MARQUEE_OFFSET_W..CHROME_MARQUEE_OFFSET_W + 4]
            .copy_from_slice(&(-30.0f32).to_le_bytes());
        marquee[CHROME_MARQUEE_OFFSET_H..CHROME_MARQUEE_OFFSET_H + 4]
            .copy_from_slice(&(-20.0f32).to_le_bytes());
        buf.extend_from_slice(&marquee);

        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");
        let m = chrome.marquee.expect("marquee present");
        assert_eq!((m.w, m.h), (0.0, 0.0));
    }
}
