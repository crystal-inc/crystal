use super::*;
use crate::delta::generated_layout_v2::*;
use crate::scene::apply_delta_v2::DeltaError;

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
    buf[CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT
        ..CHROME_HEADER_OFFSET_COMPONENTSETOUTLINECOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    // hasMarquee set; hasHover clear.
    buf[CHROME_HEADER_OFFSET_FLAGS..CHROME_HEADER_OFFSET_FLAGS + 2]
        .copy_from_slice(&CHROME_HEADER_FLAG_HAS_MARQUEE.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_THEME] = 1; // dark
    buf[CHROME_HEADER_OFFSET_SELECTIONCOLOR..CHROME_HEADER_OFFSET_SELECTIONCOLOR + 4]
        .copy_from_slice(&0x0D99FFFFu32.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR
        ..CHROME_HEADER_OFFSET_COMPONENTSELECTIONCOLOR + 4]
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
    sel[CHROME_SELECTION_OFFSET_FLAGS] = CHROME_SELECTION_FLAG_USES_COMPONENT_ACCENT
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

    // Label record "Frame 1" (selected, not hovered) — a resolved placement on
    // a slanted edge: anchor (1,2), reading along (0.6,0.8), outward normal
    // (0.8,-0.6), a 6 CSS-px gap, aligned at the anchor, plain text.
    let label_text = "Frame 1";
    let mut label = vec![0u8; CHROME_LABEL_RECORD_SIZE];
    label[CHROME_LABEL_OFFSET_ANCHORX..CHROME_LABEL_OFFSET_ANCHORX + 4]
        .copy_from_slice(&1.0f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_ANCHORY..CHROME_LABEL_OFFSET_ANCHORY + 4]
        .copy_from_slice(&2.0f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_TANGENTX..CHROME_LABEL_OFFSET_TANGENTX + 4]
        .copy_from_slice(&0.6f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_TANGENTY..CHROME_LABEL_OFFSET_TANGENTY + 4]
        .copy_from_slice(&0.8f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_NORMALX..CHROME_LABEL_OFFSET_NORMALX + 4]
        .copy_from_slice(&0.8f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_NORMALY..CHROME_LABEL_OFFSET_NORMALY + 4]
        .copy_from_slice(&(-0.6f32).to_le_bytes());
    label[CHROME_LABEL_OFFSET_GAPPX..CHROME_LABEL_OFFSET_GAPPX + 4]
        .copy_from_slice(&6.0f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_FONTSIZEPX..CHROME_LABEL_OFFSET_FONTSIZEPX + 4]
        .copy_from_slice(&11.0f32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_COLOR..CHROME_LABEL_OFFSET_COLOR + 4]
        .copy_from_slice(&0xFFFFFFFFu32.to_le_bytes());
    label[CHROME_LABEL_OFFSET_ALIGN] = CHROME_LABEL_ALIGN_START;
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

    // Corner-handle record (box 10,20 100×50 rot 0.5, skew -0.25;
    // radii 4/8/12/16). Sits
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
    corner[CHROME_CORNER_HANDLE_OFFSET_SKEW..CHROME_CORNER_HANDLE_OFFSET_SKEW + 4]
        .copy_from_slice(&(-0.25f32).to_le_bytes());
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
    // before the Component Set outline records and trailing blob.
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

    let mut component_set_outline = vec![0u8; CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE];
    component_set_outline
        [CHROME_COMPONENT_SET_OUTLINE_OFFSET_X..CHROME_COMPONENT_SET_OUTLINE_OFFSET_X + 4]
        .copy_from_slice(&11.0f32.to_le_bytes());
    component_set_outline
        [CHROME_COMPONENT_SET_OUTLINE_OFFSET_Y..CHROME_COMPONENT_SET_OUTLINE_OFFSET_Y + 4]
        .copy_from_slice(&12.0f32.to_le_bytes());
    component_set_outline
        [CHROME_COMPONENT_SET_OUTLINE_OFFSET_W..CHROME_COMPONENT_SET_OUTLINE_OFFSET_W + 4]
        .copy_from_slice(&130.0f32.to_le_bytes());
    component_set_outline
        [CHROME_COMPONENT_SET_OUTLINE_OFFSET_H..CHROME_COMPONENT_SET_OUTLINE_OFFSET_H + 4]
        .copy_from_slice(&90.0f32.to_le_bytes());
    buf.extend_from_slice(&component_set_outline);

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
    assert_eq!(chrome.component_selection_color, 0x7B61FFFF);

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
            skew: 0.0,
        }
    );
    assert!(sel.uses_component_accent);
    assert!(sel.is_primary);
    assert!(sel.show_handles);
    assert!(!sel.is_drop_target);
    assert_eq!(sel.handle_mask, 0xFF);

    // Snap line.
    assert_eq!(chrome.snap_lines.len(), 1);
    assert_eq!(
        chrome.snap_lines[0],
        SnapLine {
            axis: 1,
            value: 42.0,
            from: 0.0,
            to: 0.0,
            contacts: vec![]
        }
    );

    // Marquee present (rotation forced to 0), hover absent.
    assert_eq!(
        chrome.marquee,
        Some(ChromeBox {
            x: 5.0,
            y: 6.0,
            w: 7.0,
            h: 8.0,
            rotation: 0.0,
            skew: 0.0,
        })
    );
    assert!(chrome.hover.is_empty());

    // Label placement + text + flags from the blob.
    assert_eq!(chrome.labels.len(), 1);
    let label = &chrome.labels[0];
    assert_eq!(label.text, "Frame 1");
    assert_eq!((label.anchor_x, label.anchor_y), (1.0, 2.0));
    assert_eq!((label.tangent_x, label.tangent_y), (0.6, 0.8));
    assert_eq!((label.normal_x, label.normal_y), (0.8, -0.6));
    assert_eq!(label.gap_px, 6.0);
    assert_eq!(label.font_size, 11.0);
    assert_eq!(label.color, 0xFFFFFFFF);
    assert_eq!(label.align, ChromeLabelAlign::Start);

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
            skew: -0.25,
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
                skew: 0.0,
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
        ChromeLayoutGrid {
            x: 400.0,
            y: 410.0,
            w: 20.0,
            h: 200.0,
            color: 0xFF000033
        }
    );
    assert_eq!(
        chrome.layout_grids[1],
        ChromeLayoutGrid {
            x: 400.0,
            y: 410.0,
            w: 300.0,
            h: 16.0,
            color: 0xFF000033
        }
    );
    assert_eq!(
        chrome.component_set_outlines,
        vec![ChromeBox {
            x: 11.0,
            y: 12.0,
            w: 130.0,
            h: 90.0,
            rotation: 0.0,
            skew: 0.0,
        }]
    );
}

/// One hover-contour vertex record, laid out at the generated offsets.
fn hover_vertex_bytes(
    anchor: (f32, f32),
    handle_in: Option<(f32, f32)>,
    handle_out: Option<(f32, f32)>,
    starts_sub_path: bool,
) -> Vec<u8> {
    let mut rec = vec![0u8; CHROME_HOVER_VERTEX_RECORD_SIZE];
    let mut put = |off: usize, value: f32| rec[off..off + 4].copy_from_slice(&value.to_le_bytes());
    put(CHROME_HOVER_VERTEX_OFFSET_AX, anchor.0);
    put(CHROME_HOVER_VERTEX_OFFSET_AY, anchor.1);
    let mut flags = 0u8;
    if let Some((x, y)) = handle_in {
        put(CHROME_HOVER_VERTEX_OFFSET_INX, x);
        put(CHROME_HOVER_VERTEX_OFFSET_INY, y);
        flags |= CHROME_HOVER_VERTEX_FLAG_HAS_IN;
    }
    if let Some((x, y)) = handle_out {
        put(CHROME_HOVER_VERTEX_OFFSET_OUTX, x);
        put(CHROME_HOVER_VERTEX_OFFSET_OUTY, y);
        flags |= CHROME_HOVER_VERTEX_FLAG_HAS_OUT;
    }
    if starts_sub_path {
        flags |= CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH;
    }
    rec[CHROME_HOVER_VERTEX_OFFSET_FLAGS] = flags;
    rec
}

/// A header carrying `count` hover vertices, with the flags the caller wants.
fn hover_header(count: u16, flags: u16) -> Vec<u8> {
    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_FLAGS..CHROME_HEADER_OFFSET_FLAGS + 2]
        .copy_from_slice(&flags.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT..CHROME_HEADER_OFFSET_HOVERVERTEXCOUNT + 2]
        .copy_from_slice(&count.to_le_bytes());
    buf
}

#[test]
fn decodes_component_accent_hover_contour() {
    let mut buf = hover_header(
        2,
        CHROME_HEADER_FLAG_HAS_HOVER | CHROME_HEADER_FLAG_HOVER_USES_COMPONENT_ACCENT,
    );
    buf.extend_from_slice(&hover_vertex_bytes(
        (10.0, 20.0),
        Some((5.0, 18.0)),
        Some((15.0, 22.0)),
        true,
    ));
    buf.extend_from_slice(&hover_vertex_bytes((90.0, 60.0), None, None, false));

    let chrome = decode_chrome(&buf).expect("component hover decodes");
    assert!(chrome.hover_uses_component_accent);
    assert_eq!(
        chrome.hover,
        vec![
            ChromeContourVertex {
                ax: 10.0,
                ay: 20.0,
                in_x: 5.0,
                in_y: 18.0,
                out_x: 15.0,
                out_y: 22.0,
                has_in: true,
                has_out: true,
                starts_sub_path: true,
            },
            ChromeContourVertex {
                ax: 90.0,
                ay: 60.0,
                in_x: 0.0,
                in_y: 0.0,
                out_x: 0.0,
                out_y: 0.0,
                has_in: false,
                has_out: false,
                starts_sub_path: false,
            },
        ]
    );
}

/// The vertex group is sized by the header count, not by the flag, so a buffer
/// whose hover is switched off still leaves the reader at the right offset for
/// whatever follows. Here the flag is clear and a label follows the vertices:
/// the outline is dropped and the label is still read.
#[test]
fn hover_vertices_are_walked_even_when_the_flag_is_clear() {
    let mut buf = hover_header(1, 0);
    buf[CHROME_HEADER_OFFSET_LABELCOUNT..CHROME_HEADER_OFFSET_LABELCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&hover_vertex_bytes((1.0, 2.0), None, None, true));
    buf.extend_from_slice(&label_record_bytes((7.0, 0.0), (1.0, 0.0), (0.0, -1.0), 2));
    buf.extend_from_slice(b"Hi");

    let chrome = decode_chrome(&buf).expect("buffer decodes");
    assert!(chrome.hover.is_empty(), "the flag gates the outline");
    assert_eq!(chrome.labels.len(), 1);
    assert_eq!(chrome.labels[0].text, "Hi");
    assert_eq!(chrome.labels[0].anchor_x, 7.0);
}

/// One label record: a placement plus the blob length it claims. Everything a
/// label needs to be USABLE is filled in, so a test that wants an unusable one
/// says exactly which part it is breaking.
fn label_record_bytes(
    anchor: (f32, f32),
    tangent: (f32, f32),
    normal: (f32, f32),
    text_byte_len: u16,
) -> Vec<u8> {
    let mut label = vec![0u8; CHROME_LABEL_RECORD_SIZE];
    let put = |label: &mut Vec<u8>, off: usize, value: f32| {
        label[off..off + 4].copy_from_slice(&value.to_le_bytes());
    };
    put(&mut label, CHROME_LABEL_OFFSET_ANCHORX, anchor.0);
    put(&mut label, CHROME_LABEL_OFFSET_ANCHORY, anchor.1);
    put(&mut label, CHROME_LABEL_OFFSET_TANGENTX, tangent.0);
    put(&mut label, CHROME_LABEL_OFFSET_TANGENTY, tangent.1);
    put(&mut label, CHROME_LABEL_OFFSET_NORMALX, normal.0);
    put(&mut label, CHROME_LABEL_OFFSET_NORMALY, normal.1);
    put(&mut label, CHROME_LABEL_OFFSET_GAPPX, 6.0);
    put(&mut label, CHROME_LABEL_OFFSET_FONTSIZEPX, 11.0);
    label[CHROME_LABEL_OFFSET_TEXTBYTELEN..CHROME_LABEL_OFFSET_TEXTBYTELEN + 2]
        .copy_from_slice(&text_byte_len.to_le_bytes());
    label
}

/// A chrome header carrying nothing but `count` label records.
fn label_only_header(count: u16) -> Vec<u8> {
    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_LABELCOUNT..CHROME_HEADER_OFFSET_LABELCOUNT + 2]
        .copy_from_slice(&count.to_le_bytes());
    buf
}

#[test]
fn label_visibility_defaults_to_lod_without_the_fit_flag() {
    let mut buf = label_only_header(2);
    let mut label = label_record_bytes((0.0, 0.0), (1.0, 0.0), (0.0, -1.0), 1);
    buf.extend_from_slice(&label);
    label[CHROME_LABEL_OFFSET_FITBASEDVISIBILITY] = 1;
    buf.extend_from_slice(&label);
    buf.extend_from_slice(b"AB");
    let chrome = decode_chrome(&buf).unwrap();
    assert!(!chrome.labels[0].fit_based_visibility);
    assert!(chrome.labels[1].fit_based_visibility);
}

/// The wire-boundary guard on a placement: a non-finite number anywhere in it,
/// or a direction that is the origin, keeps that label out of the paint pass —
/// where it would otherwise be normalized into NaN and land nowhere at all.
///
/// The buffer stays valid and the OTHER label is still drawn, which is the
/// point: labels are independent, so one corrupt record costs one name.
#[test]
fn an_unusable_label_placement_is_dropped_and_its_neighbour_kept() {
    let broken = [
        ("nan anchor", (f32::NAN, 0.0), (1.0, 0.0), (0.0, -1.0)),
        (
            "infinite anchor",
            (0.0, f32::INFINITY),
            (1.0, 0.0),
            (0.0, -1.0),
        ),
        ("nan tangent", (0.0, 0.0), (f32::NAN, 0.0), (0.0, -1.0)),
        ("zero tangent", (0.0, 0.0), (0.0, 0.0), (0.0, -1.0)),
        ("nan normal", (0.0, 0.0), (1.0, 0.0), (0.0, f32::NAN)),
        ("zero normal", (0.0, 0.0), (1.0, 0.0), (0.0, 0.0)),
    ];

    for (what, anchor, tangent, normal) in broken {
        let mut buf = label_only_header(2);
        buf.extend_from_slice(&label_record_bytes(anchor, tangent, normal, 3));
        buf.extend_from_slice(&label_record_bytes((5.0, 6.0), (1.0, 0.0), (0.0, -1.0), 4));
        buf.extend_from_slice(b"BadGood");

        let chrome = decode_chrome(&buf)
            .unwrap_or_else(|_| panic!("{what}: the buffer is still a valid one"));
        assert_eq!(chrome.labels.len(), 1, "{what}: the bad label is dropped");
        // The survivor's text is its OWN, which is the whole reason the dropped
        // record's blob slice is still consumed: the blob is positional, and
        // skipping three bytes would have handed this label "dGoo".
        assert_eq!(chrome.labels[0].text, "Good", "{what}: blob stayed aligned");
        assert_eq!(chrome.labels[0].anchor_x, 5.0, "{what}");
    }
}

/// A non-finite gap or font size is the same kind of corruption as a non-finite
/// anchor: it would reach the draw as a NaN offset or a NaN glyph size.
#[test]
fn a_non_finite_gap_or_font_size_drops_the_label() {
    for offset in [CHROME_LABEL_OFFSET_GAPPX, CHROME_LABEL_OFFSET_FONTSIZEPX] {
        let mut buf = label_only_header(1);
        let mut label = label_record_bytes((0.0, 0.0), (1.0, 0.0), (0.0, -1.0), 2);
        label[offset..offset + 4].copy_from_slice(&f32::NAN.to_le_bytes());
        buf.extend_from_slice(&label);
        buf.extend_from_slice(b"Hi");

        let chrome = decode_chrome(&buf).expect("the buffer is still valid");
        assert!(
            chrome.labels.is_empty(),
            "offset {offset} must gate the label"
        );
    }
}

/// An alignment or kind byte this build does not know is a label somebody still
/// wants to read, so it lands on the defined default instead of failing the
/// buffer or panicking.
#[test]
fn an_unknown_align_byte_falls_back_to_the_default() {
    let mut buf = label_only_header(1);
    let mut label = label_record_bytes((0.0, 0.0), (1.0, 0.0), (0.0, -1.0), 2);
    label[CHROME_LABEL_OFFSET_ALIGN] = 0xEE;
    buf.extend_from_slice(&label);
    buf.extend_from_slice(b"Hi");

    let chrome = decode_chrome(&buf).expect("the buffer is still valid");
    assert_eq!(chrome.labels.len(), 1);
    assert_eq!(chrome.labels[0].align, ChromeLabelAlign::Start);
}

/// Every alignment byte the schema defines round-trips to its own variant —
/// the fallback above must not be swallowing a real value.
#[test]
fn every_defined_align_byte_decodes_to_its_own_variant() {
    let aligns = [
        (CHROME_LABEL_ALIGN_START, ChromeLabelAlign::Start),
        (CHROME_LABEL_ALIGN_CENTER, ChromeLabelAlign::Center),
        (CHROME_LABEL_ALIGN_END, ChromeLabelAlign::End),
    ];

    for (align_byte, align) in aligns {
        let mut buf = label_only_header(1);
        let mut label = label_record_bytes((0.0, 0.0), (1.0, 0.0), (0.0, -1.0), 2);
        label[CHROME_LABEL_OFFSET_ALIGN] = align_byte;
        buf.extend_from_slice(&label);
        buf.extend_from_slice(b"Hi");

        let chrome = decode_chrome(&buf).expect("the buffer is still valid");
        assert_eq!(chrome.labels[0].align, align);
    }
}

/// The wire-boundary guard: one non-finite coordinate discards the whole
/// outline rather than letting a corrupted or fuzzed value into the path
/// builder. The handle endpoints are checked even where their flag is clear —
/// a cleared flag is not a promise about the bytes beside it.
#[test]
fn a_non_finite_hover_vertex_drops_the_whole_outline() {
    for bad in [(f32::NAN, 0.0), (0.0, f32::INFINITY)] {
        let mut buf = hover_header(2, CHROME_HEADER_FLAG_HAS_HOVER);
        buf.extend_from_slice(&hover_vertex_bytes((0.0, 0.0), None, None, true));
        buf.extend_from_slice(&hover_vertex_bytes(bad, None, None, false));
        let chrome = decode_chrome(&buf).expect("buffer decodes");
        assert!(chrome.hover.is_empty(), "{bad:?} must not reach the draw");
    }

    let mut buf = hover_header(1, CHROME_HEADER_FLAG_HAS_HOVER);
    buf.extend_from_slice(&hover_vertex_bytes(
        (0.0, 0.0),
        Some((f32::NAN, 0.0)),
        None,
        true,
    ));
    assert!(decode_chrome(&buf).expect("decodes").hover.is_empty());
}

/// A hover count the buffer cannot cover is a truncated buffer, not a partial
/// outline.
#[test]
fn a_truncated_hover_contour_is_rejected() {
    let mut buf = hover_header(2, CHROME_HEADER_FLAG_HAS_HOVER);
    buf.extend_from_slice(&hover_vertex_bytes((0.0, 0.0), None, None, true));
    assert_eq!(decode_chrome(&buf), Err(DeltaError::Truncated));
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
    assert!(chrome.component_set_outlines.is_empty());
    assert_eq!(chrome.marquee, None);
    assert!(chrome.hover.is_empty());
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
    assert_eq!(
        bbox.w, 0.0,
        "negative w must clamp to 0.0, not pass through raw"
    );
    assert_eq!(
        bbox.h, 0.0,
        "negative h must clamp to 0.0, not pass through raw"
    );
}

#[test]
fn decode_clamps_nan_corner_handle_dimensions_to_a_finite_value() {
    let buf = build_corner_handle_only_buffer(f32::NAN, f32::NAN);
    let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");
    let bbox = &chrome.corner_handles[0].bbox;
    assert!(
        bbox.w.is_finite(),
        "NaN w must not pass through raw, got {}",
        bbox.w
    );
    assert!(
        bbox.h.is_finite(),
        "NaN h must not pass through raw, got {}",
        bbox.h
    );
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

#[test]
fn selection_contour_uses_hover_vertex_layout_without_shifting_later_records() {
    let mut bytes = build_chrome_buffer();
    let count_at = CHROME_HEADER_SIZE + CHROME_SELECTION_OFFSET_CONTOURVERTEXCOUNT;
    bytes[count_at..count_at + 2].copy_from_slice(&1u16.to_le_bytes());
    let mut vertex = vec![0; CHROME_HOVER_VERTEX_RECORD_SIZE];
    vertex[CHROME_HOVER_VERTEX_OFFSET_AX..CHROME_HOVER_VERTEX_OFFSET_AX + 4]
        .copy_from_slice(&17f32.to_le_bytes());
    vertex[CHROME_HOVER_VERTEX_OFFSET_FLAGS] = CHROME_HOVER_VERTEX_FLAG_STARTS_SUB_PATH;
    let at = CHROME_HEADER_SIZE + CHROME_SELECTION_RECORD_SIZE;
    bytes.splice(at..at, vertex);
    let expected = decode_chrome(&build_chrome_buffer()).unwrap();
    let mut actual = decode_chrome(&bytes).unwrap();
    assert_eq!(actual.selection[0].contour[0].ax, 17.0);
    assert!(actual.selection[0].contour[0].starts_sub_path);
    actual.selection[0].contour.clear();
    assert_eq!(actual, expected);
    bytes[at..at + 4].copy_from_slice(&f32::NAN.to_le_bytes());
    assert_eq!(decode_chrome(&bytes).unwrap(), expected);
    bytes.truncate(at + CHROME_HOVER_VERTEX_RECORD_SIZE - 1);
    assert_eq!(decode_chrome(&bytes), Err(DeltaError::Truncated));
}

#[test]
fn auto_layout_marks_decode_all_kinds_and_reject_truncation() {
    let mut bytes = vec![0; CHROME_HEADER_SIZE];
    bytes[CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT..CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT + 2]
        .copy_from_slice(&5u16.to_le_bytes());
    for kind in 0..5u8 {
        for value in [-10.5f32, 20.0, 5.0, -7.25, 9.0, 11.0, -3.0, 8.0] {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        bytes.extend_from_slice(&0x0d99ffffu32.to_le_bytes());
        bytes.extend_from_slice(&[kind, kind % 2, 0, 0]);
    }
    let state = decode_chrome(&bytes).unwrap();
    assert_eq!(state.auto_layout_marks.len(), 5);
    for (i, mark) in state.auto_layout_marks.iter().enumerate() {
        assert_eq!(
            mark.points,
            [(-10.5, 20.0), (5.0, -7.25), (9.0, 11.0), (-3.0, 8.0)]
        );
        assert_eq!(mark.color, 0x0d99ffff);
        assert_eq!(mark.emphasized, i % 2 == 1);
        assert_eq!(
            mark.kind,
            [
                ChromeAutoLayoutMarkKind::ContentDash,
                ChromeAutoLayoutMarkKind::GapBand,
                ChromeAutoLayoutMarkKind::GapHandle,
                ChromeAutoLayoutMarkKind::PaddingHandle,
                ChromeAutoLayoutMarkKind::InsertionSlot
            ][i]
        );
    }
    bytes.pop();
    assert!(matches!(decode_chrome(&bytes), Err(DeltaError::Truncated)));
}

#[test]
fn auto_layout_discards_unknown_and_nonfinite_marks_without_losing_later_marks() {
    let mut bytes = vec![0; CHROME_HEADER_SIZE];
    bytes[CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT..CHROME_HEADER_OFFSET_AUTOLAYOUTMARKCOUNT + 2]
        .copy_from_slice(&3u16.to_le_bytes());
    for kind in [255u8, 0, 4] {
        for value in [
            if kind == 0 { f32::NAN } else { 1.0 },
            2.0,
            3.0,
            4.0,
            1.0,
            2.0,
            3.0,
            4.0,
        ] {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        bytes.extend_from_slice(&0x0d99ffffu32.to_le_bytes());
        bytes.extend_from_slice(&[kind, 1, 0, 0]);
    }
    let state = decode_chrome(&bytes).unwrap();
    assert_eq!(state.auto_layout_marks.len(), 1);
    assert_eq!(
        state.auto_layout_marks[0].kind,
        ChromeAutoLayoutMarkKind::InsertionSlot
    );
}

#[test]
fn snap_contacts_decode_and_truncation_is_rejected() {
    let mut bytes = vec![0u8; CHROME_HEADER_SIZE + CHROME_SNAP_LINE_RECORD_SIZE];
    bytes[CHROME_HEADER_OFFSET_SNAPLINECOUNT..CHROME_HEADER_OFFSET_SNAPLINECOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    let at = CHROME_HEADER_SIZE;
    bytes[at + CHROME_SNAP_LINE_OFFSET_CONTACTCOUNT..at + CHROME_SNAP_LINE_OFFSET_CONTACTCOUNT + 2]
        .copy_from_slice(&2u16.to_le_bytes());
    for (offset, value) in [
        (CHROME_SNAP_LINE_OFFSET_VALUE, 10.0f32),
        (CHROME_SNAP_LINE_OFFSET_FROM, 20.0),
        (CHROME_SNAP_LINE_OFFSET_TO, 80.0),
    ] {
        bytes[at + offset..at + offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    for value in [10.0f32, 20.0, 10.0, 80.0] {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    let decoded = decode_chrome(&bytes).unwrap();
    assert_eq!(
        decoded.snap_lines[0],
        SnapLine {
            axis: 0,
            value: 10.0,
            from: 20.0,
            to: 80.0,
            contacts: vec![(10.0, 20.0), (10.0, 80.0)]
        }
    );
    bytes.pop();
    assert!(decode_chrome(&bytes).is_err());
}

#[test]
fn scene_reveal_decodes_before_label_blob_and_sanitizes_presentation() {
    let mut buf =
        vec![0u8; CHROME_HEADER_SIZE + CHROME_LABEL_RECORD_SIZE + CHROME_SCENE_REVEAL_RECORD_SIZE];
    buf[CHROME_HEADER_OFFSET_LABELCOUNT..CHROME_HEADER_OFFSET_LABELCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_SCENEREVEALCOUNT..CHROME_HEADER_OFFSET_SCENEREVEALCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    let label = CHROME_HEADER_SIZE;
    buf[label + CHROME_LABEL_OFFSET_TANGENTX..label + CHROME_LABEL_OFFSET_TANGENTX + 4]
        .copy_from_slice(&1f32.to_le_bytes());
    buf[label + CHROME_LABEL_OFFSET_NORMALY..label + CHROME_LABEL_OFFSET_NORMALY + 4]
        .copy_from_slice(&(-1f32).to_le_bytes());
    buf[label + CHROME_LABEL_OFFSET_TEXTBYTELEN..label + CHROME_LABEL_OFFSET_TEXTBYTELEN + 4]
        .copy_from_slice(&4u32.to_le_bytes());
    let base = CHROME_HEADER_SIZE + CHROME_LABEL_RECORD_SIZE;
    buf[base + CHROME_SCENE_REVEAL_OFFSET_ID..base + CHROME_SCENE_REVEAL_OFFSET_ID + 4]
        .copy_from_slice(&7u32.to_le_bytes());
    buf[base + CHROME_SCENE_REVEAL_OFFSET_CLIP..base + CHROME_SCENE_REVEAL_OFFSET_CLIP + 4]
        .copy_from_slice(&0.5f32.to_le_bytes());
    buf[base + CHROME_SCENE_REVEAL_OFFSET_OPACITY..base + CHROME_SCENE_REVEAL_OFFSET_OPACITY + 4]
        .copy_from_slice(&(-1f32).to_le_bytes());
    buf.extend_from_slice(b"name");
    let chrome = decode_chrome(&buf).unwrap();
    assert_eq!(chrome.labels[0].text, "name");
    assert_eq!(
        chrome.scene_reveals,
        vec![ChromeSceneReveal {
            id: 7,
            clip: 0.5,
            opacity: 0.
        }]
    );
    buf[base + CHROME_SCENE_REVEAL_OFFSET_CLIP..base + CHROME_SCENE_REVEAL_OFFSET_CLIP + 4]
        .copy_from_slice(&f32::NAN.to_le_bytes());
    assert!(decode_chrome(&buf).unwrap().scene_reveals.is_empty());
    assert!(decode_chrome(&buf[..base + 4]).is_err());
}

// Historical overlay bytes remain accepted but no longer affect chrome.
#[test]
fn retired_overlay_record_is_ignored_without_shifting_following_records() {
    let vertex = hover_vertex_bytes((7.0, 9.0), None, None, true);
    let mut current = hover_header(1, CHROME_HEADER_FLAG_HAS_HOVER);
    current.extend_from_slice(&vertex);
    let mut historical = hover_header(
        1,
        CHROME_HEADER_FLAG_HAS_HOVER | CHROME_HEADER_FLAG_HAS_FOCUS_DIM,
    );
    historical.extend_from_slice(&[0u8; CHROME_FOCUS_DIM_RECORD_SIZE]);
    historical.extend_from_slice(&vertex);
    assert_eq!(
        decode_chrome(&historical).unwrap(),
        decode_chrome(&current).unwrap(),
    );
}

#[test]
fn truncated_retired_overlay_record_is_rejected() {
    let mut buf = hover_header(0, CHROME_HEADER_FLAG_HAS_FOCUS_DIM);
    buf.extend_from_slice(&[0u8; CHROME_FOCUS_DIM_RECORD_SIZE - 1]);
    assert_eq!(decode_chrome(&buf), Err(DeltaError::Truncated));
}

#[test]
fn optional_instance_tracks_share_the_encoder_fixture_and_leave_the_next_record_aligned() {
    use crate::render::animations::player::Placement;
    use crate::render::animations::transition::{FadeCurve, TintFade, WorldPlacementTransition};
    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&2u16.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    buf.extend_from_slice(include_bytes!(
        "../../../tests/fixtures/animations/instance-transitions.bin"
    ));
    let instances = decode_chrome(&buf).unwrap().animations;
    assert_eq!(
        (
            instances[0].id,
            instances[0].generation,
            instances[0].clip_id,
            instances[0].elapsed_ms
        ),
        (7, 3, 2, 23.)
    );
    assert_eq!(
        instances[0].placement,
        Placement::World([10., 0., 20., 0., 20., 10., 10., 10.])
    );
    assert_eq!(instances[0].tints, [0xffee0080, 0x556677ff]);
    assert_eq!(
        instances[0].placement_transition,
        Some(WorldPlacementTransition {
            start_ms: 5.,
            duration_ms: 200.,
            from: [0., 0., 10., 0., 10., 10., 0., 10.]
        })
    );
    assert_eq!(
        instances[0].tint_fade,
        Some(TintFade {
            start_ms: 18.,
            duration_ms: 120.,
            opacity: 0.75,
            curve: FadeCurve::CubicOut
        })
    );
    assert_eq!(
        (instances[1].id, instances[1].tints.as_slice()),
        (8, &[0x123456ff][..])
    );
    assert!(instances[1].placement_transition.is_none() && instances[1].tint_fade.is_none());

    let placement = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_SIZE + 8;
    let fade = placement + ANIMATION_PLACEMENT_TRANSITION_SIZE;
    for (at, value) in [
        (
            CHROME_HEADER_SIZE + ANIMATION_INSTANCE_OFFSET_FLAGS,
            8 | 16 | 1,
        ),
        (CHROME_HEADER_SIZE + ANIMATION_INSTANCE_OFFSET_FLAGS, 64),
        (
            placement + ANIMATION_PLACEMENT_TRANSITION_OFFSET_DURATION_MS,
            0,
        ),
        (
            placement + ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM0,
            f32::NAN.to_bits(),
        ),
        (
            fade + ANIMATION_TINT_FADE_OFFSET_START_MS,
            (-1f32).to_bits(),
        ),
        (
            fade + ANIMATION_TINT_FADE_OFFSET_DURATION_MS,
            f32::INFINITY.to_bits(),
        ),
        (fade + ANIMATION_TINT_FADE_OFFSET_OPACITY, 2f32.to_bits()),
        (fade + ANIMATION_TINT_FADE_OFFSET_EASING, 9),
    ] {
        let mut corrupt = buf.clone();
        corrupt[at..at + 4].copy_from_slice(&value.to_le_bytes());
        assert!(
            decode_chrome(&corrupt).is_err(),
            "accepted invalid track at {at}"
        );
    }
    assert!(decode_chrome(&buf[..fade + 3]).is_err());
}

#[test]
fn a_followed_node_shares_the_encoder_fixture_and_leaves_the_next_record_aligned() {
    use crate::render::animations::player::Placement;
    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&2u16.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    buf.extend_from_slice(include_bytes!(
        "../../../tests/fixtures/animations/instance-follow.bin"
    ));
    let instances = decode_chrome(&buf).unwrap().animations;
    assert_eq!(
        (
            instances[0].id,
            instances[0].follow_node,
            instances[0].tints.as_slice()
        ),
        (9, Some(42), &[0x123456ff][..])
    );
    assert_eq!(
        instances[0].placement,
        Placement::World([10., 0., 20., 0., 20., 10., 10., 10.])
    );
    assert_eq!((instances[1].id, instances[1].follow_node), (10, None));

    // A screen placement has no box to follow.
    let flags = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_OFFSET_FLAGS;
    let mut screen = buf.clone();
    screen[flags..flags + 4].copy_from_slice(
        &(ANIMATION_INSTANCE_FLAG_FOLLOW_NODE | ANIMATION_INSTANCE_FLAG_SCREEN).to_le_bytes(),
    );
    assert!(decode_chrome(&screen).is_err());
    let follow = CHROME_HEADER_SIZE + ANIMATION_INSTANCE_SIZE + 4;
    assert!(decode_chrome(&buf[..follow + 3]).is_err());
}

#[test]
fn frame_growth_fixture_preserves_precise_heights_quads_and_rejects_malformed_tracks() {
    use crate::delta::generated_layout_v2::*;
    let wire = include_bytes!("../../../tests/fixtures/animations/frame-growth.bin");
    let c = decode_chrome(wire).unwrap();
    let t = &c.frame_growth.tracks[0];
    assert_eq!(
        (t.id, t.generation, t.from, t.to, t.elapsed, t.duration),
        (2, 1, 25.125, 80.875, 0., 300.)
    );
    assert_eq!(c.frame_growth.placements[&7].quad[0], 242.123456789);
    let base =
        wire.len() - ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE - ANIMATION_FRAME_GROWTH_TRACK_SIZE;
    for (offset, value) in [
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT, 0.),
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT, f64::NAN),
        (ANIMATION_FRAME_GROWTH_TRACK_OFFSET_DURATION_MS, -1.),
    ] {
        let mut bad = wire.to_vec();
        bad[base + offset..base + offset + 8].copy_from_slice(&value.to_le_bytes());
        assert!(decode_chrome(&bad).is_err());
    }
    for len in base - 4..wire.len() {
        assert!(decode_chrome(&wire[..len]).is_err());
    }
}
