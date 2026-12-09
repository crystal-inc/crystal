use super::super::apply_delta_v2::{Cursor, DeltaError};
use super::types::*;
use crate::delta::generated_layout_v2::CHROME_SELECTION_OFFSET_CONTOURVERTEXCOUNT;
use crate::delta::generated_layout_v2::*;
use crate::delta::generated_layout_v2::{
    CHROME_AUTO_LAYOUT_MARK_KIND_CONTENT_DASH, CHROME_AUTO_LAYOUT_MARK_KIND_GAP_BAND,
    CHROME_AUTO_LAYOUT_MARK_KIND_GAP_HANDLE, CHROME_AUTO_LAYOUT_MARK_KIND_INSERTION_SLOT,
    CHROME_AUTO_LAYOUT_MARK_KIND_PADDING_HANDLE, CHROME_AUTO_LAYOUT_MARK_OFFSET_COLOR,
    CHROME_AUTO_LAYOUT_MARK_OFFSET_KIND, CHROME_AUTO_LAYOUT_MARK_OFFSET_STATE,
    CHROME_AUTO_LAYOUT_MARK_OFFSET_X1, CHROME_AUTO_LAYOUT_MARK_OFFSET_X2,
    CHROME_AUTO_LAYOUT_MARK_OFFSET_X3, CHROME_AUTO_LAYOUT_MARK_OFFSET_X4,
    CHROME_AUTO_LAYOUT_MARK_OFFSET_Y1, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y2,
    CHROME_AUTO_LAYOUT_MARK_OFFSET_Y3, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y4,
    CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE, CHROME_AUTO_LAYOUT_MARK_STATE_EMPHASIZED,
    CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT, CHROME_HEADER_OFFSET_SCENEREVEALCOUNT,
    CHROME_SCENE_REVEAL_OFFSET_CLIP, CHROME_SCENE_REVEAL_OFFSET_ID,
    CHROME_SCENE_REVEAL_OFFSET_OPACITY, CHROME_SCENE_REVEAL_RECORD_SIZE,
};
use crate::delta::generated_layout_v2::{
    CHROME_COMPONENT_SET_OUTLINE_OFFSET_H, CHROME_COMPONENT_SET_OUTLINE_OFFSET_W,
    CHROME_COMPONENT_SET_OUTLINE_OFFSET_X, CHROME_COMPONENT_SET_OUTLINE_OFFSET_Y,
    CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE, CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT,
};
use crate::delta::generated_layout_v2::{
    CHROME_CORNER_HANDLE_OFFSET_H, CHROME_CORNER_HANDLE_OFFSET_R0, CHROME_CORNER_HANDLE_OFFSET_R1,
    CHROME_CORNER_HANDLE_OFFSET_R2, CHROME_CORNER_HANDLE_OFFSET_R3,
    CHROME_CORNER_HANDLE_OFFSET_ROTATION, CHROME_CORNER_HANDLE_OFFSET_SKEW,
    CHROME_CORNER_HANDLE_OFFSET_W, CHROME_CORNER_HANDLE_OFFSET_X, CHROME_CORNER_HANDLE_OFFSET_Y,
    CHROME_CORNER_HANDLE_RECORD_SIZE, CHROME_CURSOR_OFFSET_COLOR, CHROME_CURSOR_OFFSET_NAMEBYTELEN,
    CHROME_CURSOR_OFFSET_X, CHROME_CURSOR_OFFSET_Y, CHROME_CURSOR_RECORD_SIZE,
    CHROME_HEADER_FLAG_HAS_HOVER, CHROME_HEADER_FLAG_HAS_MARQUEE,
    CHROME_HEADER_FLAG_HOVER_USES_COMPONENT_ACCENT, CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR,
    CHROME_HEADER_OFFSET_CORNERHANDLECOUNT, CHROME_HEADER_OFFSET_CURSORCOUNT,
    CHROME_HEADER_OFFSET_FLAGS, CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT,
    CHROME_HEADER_OFFSET_LABELCOUNT, CHROME_HEADER_OFFSET_LAYOUTGRIDCOUNT,
    CHROME_HEADER_OFFSET_MEASURELINECOUNT, CHROME_HEADER_OFFSET_PATHVERTEXCOUNT,
    CHROME_HEADER_OFFSET_PENGUIDECOUNT, CHROME_HEADER_OFFSET_REMOTESELECTIONCOUNT,
    CHROME_HEADER_OFFSET_SELECTIONCOLOR, CHROME_HEADER_OFFSET_SELECTIONCOUNT,
    CHROME_HEADER_OFFSET_SNAPLINECOUNT, CHROME_HEADER_OFFSET_THEME, CHROME_HEADER_SIZE,
    CHROME_HOVER_VERTEX_FLAG_HAS_IN, CHROME_HOVER_VERTEX_FLAG_HAS_OUT,
    CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH, CHROME_HOVER_VERTEX_OFFSET_AX,
    CHROME_HOVER_VERTEX_OFFSET_AY, CHROME_HOVER_VERTEX_OFFSET_FLAGS,
    CHROME_HOVER_VERTEX_OFFSET_INX, CHROME_HOVER_VERTEX_OFFSET_INY,
    CHROME_HOVER_VERTEX_OFFSET_OUTX, CHROME_HOVER_VERTEX_OFFSET_OUTY,
    CHROME_HOVER_VERTEX_RECORD_SIZE, CHROME_LABEL_ALIGN_CENTER, CHROME_LABEL_ALIGN_END,
    CHROME_LABEL_OFFSET_ALIGN, CHROME_LABEL_OFFSET_ANCHORX, CHROME_LABEL_OFFSET_ANCHORY,
    CHROME_LABEL_OFFSET_COLOR, CHROME_LABEL_OFFSET_FITBASEDVISIBILITY,
    CHROME_LABEL_OFFSET_FONTSIZEPX, CHROME_LABEL_OFFSET_GAPPX, CHROME_LABEL_OFFSET_NORMALX,
    CHROME_LABEL_OFFSET_NORMALY, CHROME_LABEL_OFFSET_PILLBACKGROUND,
    CHROME_LABEL_OFFSET_PILLBORDER, CHROME_LABEL_OFFSET_PILLPADXPX, CHROME_LABEL_OFFSET_PILLPADYPX,
    CHROME_LABEL_OFFSET_PILLRADIUSPX, CHROME_LABEL_OFFSET_STYLE, CHROME_LABEL_OFFSET_TANGENTX,
    CHROME_LABEL_OFFSET_TANGENTY, CHROME_LABEL_OFFSET_TEXTBYTELEN, CHROME_LABEL_RECORD_SIZE,
    CHROME_LABEL_STYLE_PILL, CHROME_LAYOUT_GRID_OFFSET_COLOR, CHROME_LAYOUT_GRID_OFFSET_H,
    CHROME_LAYOUT_GRID_OFFSET_W, CHROME_LAYOUT_GRID_OFFSET_X, CHROME_LAYOUT_GRID_OFFSET_Y,
    CHROME_LAYOUT_GRID_RECORD_SIZE, CHROME_MARQUEE_OFFSET_H, CHROME_MARQUEE_OFFSET_W,
    CHROME_MARQUEE_OFFSET_X, CHROME_MARQUEE_OFFSET_Y, CHROME_MARQUEE_RECT_SIZE,
    CHROME_MEASURE_LINE_FLAG_END_TICK, CHROME_MEASURE_LINE_FLAG_EQUAL_MARK,
    CHROME_MEASURE_LINE_FLAG_START_TICK, CHROME_MEASURE_LINE_OFFSET_FLAGS,
    CHROME_MEASURE_LINE_OFFSET_X1, CHROME_MEASURE_LINE_OFFSET_X2, CHROME_MEASURE_LINE_OFFSET_Y1,
    CHROME_MEASURE_LINE_OFFSET_Y2, CHROME_MEASURE_LINE_RECORD_SIZE, CHROME_PATH_VERTEX_FLAG_HAS_IN,
    CHROME_PATH_VERTEX_FLAG_HAS_OUT, CHROME_PATH_VERTEX_OFFSET_AX, CHROME_PATH_VERTEX_OFFSET_AY,
    CHROME_PATH_VERTEX_OFFSET_FLAGS, CHROME_PATH_VERTEX_OFFSET_INX, CHROME_PATH_VERTEX_OFFSET_INY,
    CHROME_PATH_VERTEX_OFFSET_OUTX, CHROME_PATH_VERTEX_OFFSET_OUTY, CHROME_PATH_VERTEX_RECORD_SIZE,
    CHROME_PEN_GUIDE_FLAG_IS_CONNECT, CHROME_PEN_GUIDE_FLAG_IS_HINT,
    CHROME_PEN_GUIDE_FLAG_IS_RUBBER_BAND, CHROME_PEN_GUIDE_OFFSET_FLAGS,
    CHROME_PEN_GUIDE_OFFSET_X1, CHROME_PEN_GUIDE_OFFSET_X2, CHROME_PEN_GUIDE_OFFSET_Y1,
    CHROME_PEN_GUIDE_OFFSET_Y2, CHROME_PEN_GUIDE_RECORD_SIZE, CHROME_REMOTE_SELECTION_OFFSET_COLOR,
    CHROME_REMOTE_SELECTION_OFFSET_H, CHROME_REMOTE_SELECTION_OFFSET_ROTATION,
    CHROME_REMOTE_SELECTION_OFFSET_W, CHROME_REMOTE_SELECTION_OFFSET_X,
    CHROME_REMOTE_SELECTION_OFFSET_Y, CHROME_REMOTE_SELECTION_RECORD_SIZE,
    CHROME_SELECTION_FLAG_IS_DROP_TARGET, CHROME_SELECTION_FLAG_IS_PRIMARY,
    CHROME_SELECTION_FLAG_SHOW_HANDLES, CHROME_SELECTION_FLAG_USES_COMPONENT_ACCENT,
    CHROME_SELECTION_OFFSET_FLAGS, CHROME_SELECTION_OFFSET_H, CHROME_SELECTION_OFFSET_HANDLEMASK,
    CHROME_SELECTION_OFFSET_ROTATION, CHROME_SELECTION_OFFSET_SKEW, CHROME_SELECTION_OFFSET_W,
    CHROME_SELECTION_OFFSET_X, CHROME_SELECTION_OFFSET_Y, CHROME_SELECTION_RECORD_SIZE,
    CHROME_SNAP_CONTACT_OFFSET_X, CHROME_SNAP_CONTACT_OFFSET_Y, CHROME_SNAP_CONTACT_RECORD_SIZE,
    CHROME_SNAP_LINE_OFFSET_AXIS, CHROME_SNAP_LINE_OFFSET_CONTACTCOUNT,
    CHROME_SNAP_LINE_OFFSET_FROM, CHROME_SNAP_LINE_OFFSET_TO, CHROME_SNAP_LINE_OFFSET_VALUE,
    CHROME_SNAP_LINE_RECORD_SIZE,
};
use crate::render::animations::player::{AnimationInstance, Placement};
use crate::render::animations::transition::{FadeCurve, TintFade, WorldPlacementTransition};

/// Read a world box at fixed offsets relative to `base`. The offsets for
/// x/y/w/h/rotation are identical across the selection / hover / label records
/// (the first five f32s), so one helper covers them; pass the record's own
/// offset consts so a future layout shuffle stays correct.
///
/// `off_skew` is `None` for the records whose layout has no shear field — the
/// remote-selection record outlines no node of ours, so its box reads a shear
/// of `0.0`, the exact identity.
#[allow(clippy::too_many_arguments)]
fn read_box(
    buf: &[u8],
    base: usize,
    off_x: usize,
    off_y: usize,
    off_w: usize,
    off_h: usize,
    off_rotation: usize,
    off_skew: Option<usize>,
) -> ChromeBox {
    ChromeBox {
        x: f32_at(buf, base + off_x),
        y: f32_at(buf, base + off_y),
        // `.max(0.0)` (P0 #16): the ONE shared decode path every `ChromeBox`
        // (selection / hover / corner-handles / remote-selection) goes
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
        skew: off_skew.map_or(0.0, |off| f32_at(buf, base + off)),
    }
}

/// Every coordinate a contour vertex carries is finite — the guard that keeps a
/// corrupted buffer out of the path builder. Handle endpoints are checked even
/// when their flag is clear, because a cleared flag is not a promise about the
/// bytes beside it.
///
/// This is the THIRD of three finite checks the outline passes, and it is not a
/// third copy of the other two: `@repo/engine`'s `nodeHitContour` guards the
/// contour's own local box before anything is placed, and the renderer's
/// `hoverContour.ts` guards the vertices once an affine has placed them. Both
/// run in the producer, which this side does not get to trust — a decoder
/// checks the bytes it is handed, whatever was true where they were written.
fn read_contour(c: &mut Cursor<'_>, count: usize) -> Result<Vec<ChromeContourVertex>, DeltaError> {
    let mut hover = Vec::with_capacity(count);
    for _ in 0..count {
        let rec = c.take(CHROME_HOVER_VERTEX_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_HOVER_VERTEX_OFFSET_FLAGS];
        hover.push(ChromeContourVertex {
            ax: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_AX),
            ay: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_AY),
            in_x: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_INX),
            in_y: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_INY),
            out_x: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_OUTX),
            out_y: f32_at(rec, CHROME_HOVER_VERTEX_OFFSET_OUTY),
            has_in: rec_flags & CHROME_HOVER_VERTEX_FLAG_HAS_IN != 0,
            has_out: rec_flags & CHROME_HOVER_VERTEX_FLAG_HAS_OUT != 0,
            starts_sub_path: rec_flags & CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH != 0,
        });
    }
    if !hover.iter().all(hover_vertex_is_finite) {
        hover.clear();
    }
    Ok(hover)
}

fn hover_vertex_is_finite(v: &ChromeContourVertex) -> bool {
    [v.ax, v.ay, v.in_x, v.in_y, v.out_x, v.out_y]
        .iter()
        .all(|value| value.is_finite())
}

/// A label placement is usable: every number it carries is finite, and both of
/// its directions are directions rather than the origin.
///
/// Same wire-boundary line `read_box` and `hover_vertex_is_finite` hold — a
/// decoder checks the bytes it is handed, whatever was true where they were
/// written. The zero-length check is the extra one a placement needs: the paint
/// pass normalizes both vectors, and normalizing `(0, 0)` yields NaN, which
/// would put a label's whole frame at no coordinate at all.
///
/// One bad label is dropped and the rest of the chrome is kept, which is the
/// opposite of the hover outline's rule and deliberately so: labels are
/// independent of each other, so losing one loses one name, while a contour
/// with a vertex missing is not a shape anyone asked to see.
fn label_placement_is_usable(label: &ChromeLabel) -> bool {
    let finite = [
        label.anchor_x,
        label.anchor_y,
        label.tangent_x,
        label.tangent_y,
        label.normal_x,
        label.normal_y,
        label.gap_px,
        label.font_size,
    ]
    .iter()
    .all(|value| value.is_finite());

    finite
        && label.tangent_x.hypot(label.tangent_y) > 0.0
        && label.normal_x.hypot(label.normal_y) > 0.0
}

/// An alignment byte this build does not know is still a label somebody wants
/// to read, so it lands on the default rather than failing the buffer.
fn label_align(byte: u8) -> ChromeLabelAlign {
    match byte {
        CHROME_LABEL_ALIGN_CENTER => ChromeLabelAlign::Center,
        CHROME_LABEL_ALIGN_END => ChromeLabelAlign::End,
        _ => ChromeLabelAlign::Start,
    }
}

/// A pill this build cannot paint — an unknown style byte, or metrics that are
/// not finite and non-negative — degrades to plain glyphs: the name is still
/// worth reading, and refusing the buffer would freeze every chrome element.
fn label_pill(rec: &[u8]) -> Option<ChromeLabelPill> {
    if rec[CHROME_LABEL_OFFSET_STYLE] != CHROME_LABEL_STYLE_PILL {
        return None;
    }
    let pill = ChromeLabelPill {
        background: u32_at(rec, CHROME_LABEL_OFFSET_PILLBACKGROUND),
        border: u32_at(rec, CHROME_LABEL_OFFSET_PILLBORDER),
        pad_x: f32_at(rec, CHROME_LABEL_OFFSET_PILLPADXPX),
        pad_y: f32_at(rec, CHROME_LABEL_OFFSET_PILLPADYPX),
        radius: f32_at(rec, CHROME_LABEL_OFFSET_PILLRADIUSPX),
    };
    [pill.pad_x, pill.pad_y, pill.radius]
        .iter()
        .all(|value| value.is_finite() && *value >= 0.0)
        .then_some(pill)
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
    let component_set_outline_count =
        u16_at(buf, CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT) as usize;
    let hover_vertex_count = u16_at(buf, CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT) as usize;
    let flags = u16_at(buf, CHROME_HEADER_OFFSET_FLAGS);
    let theme = buf[CHROME_HEADER_OFFSET_THEME];
    let selection_color = u32_at(buf, CHROME_HEADER_OFFSET_SELECTIONCOLOR);
    let component_selection_color = u32_at(buf, CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR);
    let has_marquee = flags & CHROME_HEADER_FLAG_HAS_MARQUEE != 0;
    let has_hover = flags & CHROME_HEADER_FLAG_HAS_HOVER != 0;
    let hover_uses_component_accent =
        has_hover && flags & CHROME_HEADER_FLAG_HOVER_USES_COMPONENT_ACCENT != 0;

    let mut state = ChromeState {
        selection_color,
        component_selection_color,
        hover_uses_component_accent,
        theme,
        ..ChromeState::default()
    };

    // A bounds-checked cursor over the fixed-record region (everything before the
    // trailing blob). `take` returns the record slice or `Truncated`.
    let mut c = Cursor::new(buf, CHROME_HEADER_SIZE, buf.len());

    // Per-record blob claims, in wire order: labels first, then cursors. Filled
    // as we read each record so the blob walk below stays a single linear pass.
    //
    // A label's entry is `None` when its placement failed the wire-boundary
    // check — the blob length is kept either way, because the blob is indexed by
    // record ORDER and a skipped record still owns its slice. Consuming it is
    // what keeps every LATER label's text its own.
    let mut label_claims: Vec<(Option<ChromeLabel>, usize)> = Vec::with_capacity(label_count);
    let mut cursor_byte_lens: Vec<usize> = Vec::with_capacity(cursor_count);

    // -- selection records -------------------------------------------------
    state.selection.reserve(selection_count);
    for _ in 0..selection_count {
        let rec = c.take(CHROME_SELECTION_RECORD_SIZE)?;
        let rec_flags = rec[CHROME_SELECTION_OFFSET_FLAGS];
        let contour = read_contour(
            &mut c,
            u16_at(rec, CHROME_SELECTION_OFFSET_CONTOURVERTEXCOUNT) as usize,
        )?;
        state.selection.push(ChromeSelection {
            contour,
            bbox: read_box(
                rec,
                0,
                CHROME_SELECTION_OFFSET_X,
                CHROME_SELECTION_OFFSET_Y,
                CHROME_SELECTION_OFFSET_W,
                CHROME_SELECTION_OFFSET_H,
                CHROME_SELECTION_OFFSET_ROTATION,
                Some(CHROME_SELECTION_OFFSET_SKEW),
            ),
            uses_component_accent: rec_flags & CHROME_SELECTION_FLAG_USES_COMPONENT_ACCENT != 0,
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
        let count = u16_at(rec, CHROME_SNAP_LINE_OFFSET_CONTACTCOUNT) as usize;
        let payload = c.take(count * CHROME_SNAP_CONTACT_RECORD_SIZE)?;
        let contacts = payload
            .chunks_exact(CHROME_SNAP_CONTACT_RECORD_SIZE)
            .map(|point| {
                (
                    f32_at(point, CHROME_SNAP_CONTACT_OFFSET_X),
                    f32_at(point, CHROME_SNAP_CONTACT_OFFSET_Y),
                )
            })
            .collect();
        state.snap_lines.push(SnapLine {
            axis: rec[CHROME_SNAP_LINE_OFFSET_AXIS],
            value: f32_at(rec, CHROME_SNAP_LINE_OFFSET_VALUE),
            from: f32_at(rec, CHROME_SNAP_LINE_OFFSET_FROM),
            to: f32_at(rec, CHROME_SNAP_LINE_OFFSET_TO),
            contacts,
        });
    }

    // -- marquee rect (gated on flag) — axis-aligned, no rotation or shear ---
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
            skew: 0.0,
        });
    }

    super::compatibility::skip_retired_overlay(&mut c, flags)?;

    // -- hover contour vertices (length in the header, gated on the flag) --
    // The vertex group is ALWAYS walked, because its length is what says where
    // the next record group begins; the flag only decides whether the outline is
    // kept. A buffer carrying vertices without the flag therefore draws nothing
    // rather than drawing an outline nobody asked for, and still leaves the
    // cursor in the right place.
    let hover = read_contour(&mut c, hover_vertex_count)?;
    // The wire-boundary guard `read_box` gives every box: a corrupted or fuzzed
    // non-finite coordinate never reaches the path builder. One bad vertex
    // discards the whole outline — a contour with a hole punched in it is not a
    // shape anyone asked to see.
    if has_hover && hover.iter().all(hover_vertex_is_finite) {
        state.hover = hover;
    }

    // -- label records (text comes from the trailing blob) -----------------
    for _ in 0..label_count {
        let rec = c.take(CHROME_LABEL_RECORD_SIZE)?;
        let byte_len = u16_at(rec, CHROME_LABEL_OFFSET_TEXTBYTELEN) as usize;
        let label = ChromeLabel {
            anchor_x: f32_at(rec, CHROME_LABEL_OFFSET_ANCHORX),
            anchor_y: f32_at(rec, CHROME_LABEL_OFFSET_ANCHORY),
            tangent_x: f32_at(rec, CHROME_LABEL_OFFSET_TANGENTX),
            tangent_y: f32_at(rec, CHROME_LABEL_OFFSET_TANGENTY),
            normal_x: f32_at(rec, CHROME_LABEL_OFFSET_NORMALX),
            normal_y: f32_at(rec, CHROME_LABEL_OFFSET_NORMALY),
            gap_px: f32_at(rec, CHROME_LABEL_OFFSET_GAPPX),
            font_size: f32_at(rec, CHROME_LABEL_OFFSET_FONTSIZEPX),
            color: u32_at(rec, CHROME_LABEL_OFFSET_COLOR),
            align: label_align(rec[CHROME_LABEL_OFFSET_ALIGN]),
            text: String::new(), // filled from the blob below
            fit_based_visibility: rec[CHROME_LABEL_OFFSET_FITBASEDVISIBILITY] == 1,
            pill: label_pill(rec),
        };
        let usable = label_placement_is_usable(&label);
        label_claims.push((usable.then_some(label), byte_len));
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
                Some(CHROME_CORNER_HANDLE_OFFSET_SKEW),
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
                None,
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

    // -- layout-grid records (no blob content; after pen guides) --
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

    // -- Component Set wrapper records (no blob content; before the blob) --
    state
        .component_set_outlines
        .reserve(component_set_outline_count);
    for _ in 0..component_set_outline_count {
        let rec = c.take(CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE)?;
        state.component_set_outlines.push(ChromeBox {
            x: f32_at(rec, CHROME_COMPONENT_SET_OUTLINE_OFFSET_X),
            y: f32_at(rec, CHROME_COMPONENT_SET_OUTLINE_OFFSET_Y),
            w: f32_at(rec, CHROME_COMPONENT_SET_OUTLINE_OFFSET_W).max(0.0),
            h: f32_at(rec, CHROME_COMPONENT_SET_OUTLINE_OFFSET_H).max(0.0),
            rotation: 0.0,
            skew: 0.0,
        });
    }

    // Unknown kinds and non-finite world geometry are discarded after consuming
    // the entire record, preserving later marks and the trailing label blob.
    let mark_count = u16_at(buf, CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT) as usize;
    state.auto_layout_marks.reserve(mark_count);
    for _ in 0..mark_count {
        let rec = c.take(CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE)?;
        let kind = match rec[CHROME_AUTO_LAYOUT_MARK_OFFSET_KIND] {
            CHROME_AUTO_LAYOUT_MARK_KIND_CONTENT_DASH => ChromeAutoLayoutMarkKind::ContentDash,
            CHROME_AUTO_LAYOUT_MARK_KIND_GAP_BAND => ChromeAutoLayoutMarkKind::GapBand,
            CHROME_AUTO_LAYOUT_MARK_KIND_GAP_HANDLE => ChromeAutoLayoutMarkKind::GapHandle,
            CHROME_AUTO_LAYOUT_MARK_KIND_PADDING_HANDLE => ChromeAutoLayoutMarkKind::PaddingHandle,
            CHROME_AUTO_LAYOUT_MARK_KIND_INSERTION_SLOT => ChromeAutoLayoutMarkKind::InsertionSlot,
            _ => continue,
        };
        let points = [
            (
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_X1),
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y1),
            ),
            (
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_X2),
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y2),
            ),
            (
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_X3),
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y3),
            ),
            (
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_X4),
                f32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_Y4),
            ),
        ];
        if points.iter().all(|(x, y)| x.is_finite() && y.is_finite()) {
            state.auto_layout_marks.push(ChromeAutoLayoutMark {
                points,
                kind,
                color: u32_at(rec, CHROME_AUTO_LAYOUT_MARK_OFFSET_COLOR),
                emphasized: rec[CHROME_AUTO_LAYOUT_MARK_OFFSET_STATE]
                    == CHROME_AUTO_LAYOUT_MARK_STATE_EMPHASIZED,
            });
        }
    }

    let reveal_count = u16_at(buf, CHROME_HEADER_OFFSET_SCENEREVEALCOUNT) as usize;
    // Consume every record, but bound retained presentation independently of the wire count.
    for _ in 0..reveal_count {
        let rec = c.take(CHROME_SCENE_REVEAL_RECORD_SIZE)?;
        let clip = f32_at(rec, CHROME_SCENE_REVEAL_OFFSET_CLIP);
        let opacity = f32_at(rec, CHROME_SCENE_REVEAL_OFFSET_OPACITY);
        if clip.is_finite() && opacity.is_finite() && state.scene_reveals.len() < 160 {
            state.scene_reveals.push(ChromeSceneReveal {
                id: u32_at(rec, CHROME_SCENE_REVEAL_OFFSET_ID),
                clip: clip.clamp(0.0, 1.0),
                opacity: opacity.clamp(0.0, 1.0),
            });
        }
    }

    let count = u16_at(buf, CHROME_HEADER_OFFSET_ANIMATIONCOUNT) as usize;
    if count > ANIMATION_MAX_INSTANCES
        || (count > 0
            && u16_at(buf, CHROME_HEADER_OFFSET_ANIMATIONVERSION) as u32 != ANIMATION_VERSION)
    {
        return Err(DeltaError::Truncated);
    }
    let mut ids = std::collections::HashSet::new();
    for _ in 0..count {
        let r = c.take(ANIMATION_INSTANCE_SIZE)?;
        let id = u32_at(r, ANIMATION_INSTANCE_OFFSET_ID);
        let clip_id = u32_at(r, ANIMATION_INSTANCE_OFFSET_CLIP_ID);
        let flags = u32_at(r, ANIMATION_INSTANCE_OFFSET_FLAGS);
        let elapsed = f32_at(r, ANIMATION_INSTANCE_OFFSET_ELAPSED_MS);
        let n = u32_at(r, ANIMATION_INSTANCE_OFFSET_TINT_COUNT) as usize;
        if id == 0
            || clip_id == 0
            || !ids.insert(id)
            || flags
                & !(ANIMATION_INSTANCE_FLAG_SCREEN
                    | ANIMATION_INSTANCE_FLAG_REDUCED_MOTION
                    | ANIMATION_INSTANCE_FLAG_LABELS
                    | ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION
                    | ANIMATION_INSTANCE_FLAG_TINT_FADE
                    | ANIMATION_INSTANCE_FLAG_FOLLOW_NODE)
                != 0
            || !elapsed.is_finite()
            || elapsed < 0.
            || n > ANIMATION_MAX_TINTS
        {
            return Err(DeltaError::Truncated);
        }
        let q: [f32; 8] = std::array::from_fn(|i| {
            f32_at(
                r,
                if i < 4 {
                    ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + i * 4
                } else {
                    ANIMATION_INSTANCE_OFFSET_PLACEMENT1 + (i - 4) * 4
                },
            )
        });
        if !q.iter().all(|n| n.is_finite()) || (flags & 1 != 0 && (q[4] <= 0. || q[5] <= 0.)) {
            return Err(DeltaError::Truncated);
        }
        let tints = c
            .take(n * 4)?
            .chunks_exact(4)
            .map(|r| u32_at(r, 0))
            .collect();
        let placement_transition = if flags & ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION != 0 {
            let bytes = c.take(ANIMATION_PLACEMENT_TRANSITION_SIZE)?;
            let start_ms = f32_at(bytes, ANIMATION_PLACEMENT_TRANSITION_OFFSET_START_MS);
            let duration_ms = f32_at(bytes, ANIMATION_PLACEMENT_TRANSITION_OFFSET_DURATION_MS);
            let from: [f32; 8] = std::array::from_fn(|n| {
                f32_at(
                    bytes,
                    if n < 4 {
                        ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM0 + n * 4
                    } else {
                        ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM1 + (n - 4) * 4
                    },
                )
            });
            if flags & ANIMATION_INSTANCE_FLAG_SCREEN != 0
                || !valid_transition_time(start_ms, duration_ms)
                || !from.iter().all(|v| v.is_finite())
            {
                return Err(DeltaError::Truncated);
            }
            Some(WorldPlacementTransition {
                start_ms: start_ms.into(),
                duration_ms: duration_ms.into(),
                from,
            })
        } else {
            None
        };
        let tint_fade = if flags & ANIMATION_INSTANCE_FLAG_TINT_FADE != 0 {
            let bytes = c.take(ANIMATION_TINT_FADE_SIZE)?;
            let start_ms = f32_at(bytes, ANIMATION_TINT_FADE_OFFSET_START_MS);
            let duration_ms = f32_at(bytes, ANIMATION_TINT_FADE_OFFSET_DURATION_MS);
            let opacity = f32_at(bytes, ANIMATION_TINT_FADE_OFFSET_OPACITY);
            if !valid_transition_time(start_ms, duration_ms) || !(0. ..=1.).contains(&opacity) {
                return Err(DeltaError::Truncated);
            }
            let curve = match u32_at(bytes, ANIMATION_TINT_FADE_OFFSET_EASING) {
                ANIMATION_EASING_LINEAR => FadeCurve::Linear,
                ANIMATION_EASING_EASE_OUT_CUBIC => FadeCurve::CubicOut,
                _ => return Err(DeltaError::Truncated),
            };
            Some(TintFade {
                start_ms: start_ms.into(),
                duration_ms: duration_ms.into(),
                opacity: opacity.into(),
                curve,
            })
        } else {
            None
        };
        // A followed node anchors a WORLD quad; a screen placement has no box to follow.
        let follow_node = if flags & ANIMATION_INSTANCE_FLAG_FOLLOW_NODE != 0 {
            let node = u32_at(
                c.take(ANIMATION_FOLLOW_NODE_SIZE)?,
                ANIMATION_FOLLOW_NODE_OFFSET_NODE_ID,
            );
            if flags & ANIMATION_INSTANCE_FLAG_SCREEN != 0 {
                return Err(DeltaError::Truncated);
            }
            Some(node)
        } else {
            None
        };
        state.animations.push(AnimationInstance {
            id,
            follow_node,
            clip_id,
            generation: u32_at(r, ANIMATION_INSTANCE_OFFSET_GENERATION),
            elapsed_ms: elapsed as f64,
            placement: if flags & 1 == 0 {
                Placement::World(q)
            } else {
                Placement::Screen {
                    anchor: [q[0], q[1]],
                    offset: [q[2], q[3]],
                    size: [q[4], q[5]],
                    rotation: q[6],
                }
            },
            reduced_motion: flags & 2 != 0,
            labels: flags & 4 != 0,
            placement_transition,
            tints,
            tint_fade,
        });
    }

    if flags & crate::delta::generated_layout_v2::CHROME_HEADER_FLAG_HAS_FRAME_GROWTH != 0 {
        decode_frame_growth(&mut c, &mut state)?;
    }
    // -- trailing UTF-8 blob: label texts then cursor names, in record order
    // EVERY label record's slice is taken, kept or not — the blob is positional,
    // so skipping one would hand the next label the wrong name.
    state.labels.reserve(label_claims.len());
    for (label, len) in label_claims {
        let text = take_blob_str(&mut c, len)?;
        if let Some(mut label) = label {
            label.text = text;
            state.labels.push(label);
        }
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

fn decode_frame_growth(c: &mut Cursor, state: &mut ChromeState) -> Result<(), DeltaError> {
    use crate::delta::generated_layout_v2::*;
    use crate::render::animations::frame_growth::{FrameGrowthPlacement, FrameHeightTransition};
    use crate::render::animations::player::Placement;
    let header = c.take(ANIMATION_FRAME_GROWTH_HEADER_SIZE)?;
    let count = u16_at(header, ANIMATION_FRAME_GROWTH_HEADER_OFFSET_TRACKS) as usize;
    let links = u16_at(header, ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS) as usize;
    if count > ANIMATION_MAX_FRAME_GROWTH_TRACKS || links > state.animations.len() {
        return Err(DeltaError::Truncated);
    }
    let f64_at = |r: &[u8], n: usize| f64::from_le_bytes(r[n..n + 8].try_into().unwrap());
    let mut nodes = std::collections::HashSet::new();
    for _ in 0..count {
        let r = c.take(ANIMATION_FRAME_GROWTH_TRACK_SIZE)?;
        let t = FrameHeightTransition {
            id: u32_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_NODE_ID),
            generation: u32_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_GENERATION),
            previous_generation: u32_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_PREVIOUS_GENERATION),
            from: f64_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT),
            to: f64_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT),
            elapsed: f64_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS),
            duration: f64_at(r, ANIMATION_FRAME_GROWTH_TRACK_OFFSET_DURATION_MS),
        };
        if !nodes.insert(t.id)
            || t.generation == 0
            || t.previous_generation == t.generation
            || ![t.from, t.to, t.elapsed, t.duration]
                .iter()
                .all(|v| v.is_finite())
            || t.from < 0.
            || t.to <= 0.
            || t.elapsed < 0.
            || t.duration <= 0.
            || !state.scene_reveals.iter().any(|row| row.id == t.id)
        {
            return Err(DeltaError::Truncated);
        }
        state.frame_growth.tracks.push(t);
    }
    if links > 0 {
        let instances: std::collections::HashMap<_, _> =
            state.animations.iter().map(|i| (i.id, i)).collect();
        for _ in 0..links {
            let r = c.take(ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE)?;
            let instance = u32_at(r, ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_INSTANCE_ID);
            let node = u32_at(r, ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_NODE_ID);
            let quad = std::array::from_fn(|i| {
                f64_at(r, ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_QUAD + i * 8)
            });
            let valid = instances.get(&instance).is_some_and(|i| {
                i.placement_transition.is_none()
                    && matches!(i.placement,Placement::World(q) if q==quad.map(|v|v as f32))
            });
            if !valid
                || !quad.iter().all(|v| (*v as f32).is_finite())
                || state
                    .frame_growth
                    .placements
                    .insert(instance, FrameGrowthPlacement { node, quad })
                    .is_some()
            {
                return Err(DeltaError::Truncated);
            }
        }
    }
    Ok(())
}

fn valid_transition_time(start: f32, duration: f32) -> bool {
    start.is_finite() && start >= 0. && duration.is_finite() && duration > 0.
}
