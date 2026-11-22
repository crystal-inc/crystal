import {
  readAutoLayoutMarks,
  readChromeLabels,
} from './invariants/_chromeWireReader';
import { describe, it, expect } from 'vitest';
import {
  encodeChrome,
  measureChrome,
  serializeChrome,
  type FlatChromeState,
} from '../../../src/render-core/chrome/encodeChrome';
import {
  CHROME_COMPONENT_SET_OUTLINE_OFFSETS,
  CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE,
  CHROME_CORNER_HANDLE_OFFSETS,
  CHROME_CORNER_HANDLE_RECORD_SIZE,
  CHROME_CURSOR_OFFSETS,
  CHROME_CURSOR_RECORD_SIZE,
  CHROME_HEADER_FLAGS,
  CHROME_HEADER_OFFSETS,
  CHROME_HEADER_SIZE,
  CHROME_HOVER_VERTEX_FLAGS,
  CHROME_HOVER_VERTEX_OFFSETS,
  CHROME_HOVER_VERTEX_RECORD_SIZE,
  CHROME_LABEL_ALIGNS,
  CHROME_LABEL_OFFSETS,
  CHROME_LABEL_RECORD_SIZE,
  CHROME_LAYOUT_GRID_OFFSETS,
  CHROME_LAYOUT_GRID_RECORD_SIZE,
  CHROME_MARQUEE_RECT_SIZE,
  CHROME_MARQUEE_OFFSETS,
  CHROME_MEASURE_LINE_FLAGS,
  CHROME_MEASURE_LINE_OFFSETS,
  CHROME_MEASURE_LINE_RECORD_SIZE,
  CHROME_PATH_VERTEX_FLAGS,
  CHROME_PATH_VERTEX_OFFSETS,
  CHROME_PATH_VERTEX_RECORD_SIZE,
  CHROME_PEN_GUIDE_FLAGS,
  CHROME_PEN_GUIDE_OFFSETS,
  CHROME_PEN_GUIDE_RECORD_SIZE,
  CHROME_REMOTE_SELECTION_OFFSETS,
  CHROME_REMOTE_SELECTION_RECORD_SIZE,
  CHROME_SELECTION_FLAGS,
  CHROME_SELECTION_OFFSETS,
  CHROME_SELECTION_RECORD_SIZE,
  CHROME_SNAP_LINE_OFFSETS,
  CHROME_SNAP_LINE_RECORD_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { COMPONENT_SELECTION_COLOR } from '../../../src/config';

/** A chrome state exercising every record kind + the trailing blob. */
function fullState(): FlatChromeState {
  return {
    selection: [
      {
        bbox: { x: 10, y: 20, w: 100, h: 50, rotation: 0.5, skew: -0.25 },
        usesComponentAccent: true,
        isPrimary: true,
        showHandles: true,
        isDropTarget: false,
        handleMask: 0xff,
      },
    ],
    snapLines: [
      { axis: 0, value: 12.5, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 42, from: 0, to: 500, contacts: [] },
    ],
    marquee: { x: 5, y: 6, w: 7, h: 8 },
    // A hover CONTOUR of two rings — a curved outer one and a straight inner
    // hole — so the vertex group, the handle flags and the ring boundary all
    // ride the wire populated.
    hover: {
      contour: [
        {
          ax: 1,
          ay: 2,
          inX: 0.5,
          inY: 1.5,
          outX: 1.5,
          outY: 2.5,
          hasIn: true,
          hasOut: true,
          startsSubPath: true,
        },
        {
          ax: 9,
          ay: 8,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
          hasIn: false,
          hasOut: false,
          startsSubPath: false,
        },
        {
          ax: 3,
          ay: 4,
          inX: 0,
          inY: 0,
          outX: 3.5,
          outY: 4.5,
          hasIn: false,
          hasOut: true,
          startsSubPath: true,
        },
      ],
      usesComponentAccent: true,
    },
    labels: [
      {
        anchorX: 1,
        anchorY: 2,
        tangentX: 1,
        tangentY: 0,
        normalX: 0,
        normalY: -1,
        gapPx: 6,
        fontSize: 11,
        color: 0xffffffff,
        align: 'start',
        text: 'Frame 1',
        fitBasedVisibility: true,
      },
      {
        anchorX: 5,
        anchorY: 6,
        tangentX: 0,
        tangentY: 1,
        normalX: 1,
        normalY: 0,
        gapPx: 8,
        fontSize: 12,
        color: 0x0d99ffff,
        align: 'center',
        text: 'Sékcja ₂', // multi-byte UTF-8 (é, ₂)
      },
    ],
    cursors: [{ x: 30, y: 40, color: 0xff00ffff, name: 'Ann' }],
    cornerHandles: [
      {
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        rotation: 0.5,
        skew: -0.25,
        radii: [4, 8, 12, 16],
      },
    ],
    pathVertices: [
      {
        ax: 200,
        ay: 210,
        inX: 190,
        inY: 205,
        outX: 215,
        outY: 218,
        hasIn: true,
        hasOut: true,
      },
      {
        ax: 250,
        ay: 260,
        inX: 0,
        inY: 0,
        outX: 0,
        outY: 0,
        hasIn: false,
        hasOut: false,
      },
    ],
    measureLines: [
      { x1: 50, y1: 60, x2: 150, y2: 60, startTick: true, endTick: false },
      { x1: 70, y1: 10, x2: 70, y2: 80, startTick: false, endTick: true },
    ],
    remoteSelections: [
      { x: 10, y: 20, w: 64, h: 40, rotation: 0, color: 0xff6b00ff },
      // 0.5 is exact in f32 so the wire-walk assertions can use strict `toBe`.
      { x: 90, y: 100, w: 50, h: 30, rotation: 0.5, color: 0x0d99ffff },
    ],
    penGuides: [
      {
        x1: 300,
        y1: 310,
        x2: 330,
        y2: 340,
        isRubberBand: true,
        isHint: false,
        isConnect: false,
      },
      {
        x1: 300,
        y1: 310,
        x2: 0,
        y2: 0,
        isRubberBand: false,
        isHint: true,
        isConnect: true,
      },
    ],
    layoutGrids: [
      { x: 400, y: 410, w: 20, h: 200, color: 0xff000033 },
      { x: 440, y: 410, w: 20, h: 200, color: 0xff000033 },
    ],
    autoLayoutMarks: [],
    componentSetOutlines: [{ x: 11, y: 12, w: 130, h: 90 }],
    selectionColor: 0x0d99ffff,
    componentSelectionColor: COMPONENT_SELECTION_COLOR,
    theme: 'dark',
  };
}

const utf8 = new TextEncoder();

describe('encodeChrome', () => {
  it('writes exactly the measured size', () => {
    const state = fullState();
    const buf = new ArrayBuffer(measureChrome(state));
    const view = new DataView(buf);
    const end = encodeChrome(view, 0, state);
    expect(end).toBe(measureChrome(state));
  });

  it('writes identical bytes when sizing and writing reuse encoded text', () => {
    const state = fullState();
    const cache = new Map<string, Uint8Array>();
    let encodes = 0;
    const textBytes = (text: string): Uint8Array => {
      const hit = cache.get(text);
      if (hit) return hit;
      encodes += 1;
      const bytes = utf8.encode(text);
      cache.set(text, bytes);
      return bytes;
    };
    expect(serializeChrome(state, textBytes)).toEqual(serializeChrome(state));
    expect(serializeChrome(state, textBytes)).toEqual(serializeChrome(state));
    expect(encodes).toBe(
      new Set([
        ...state.labels.map((label) => label.text),
        ...state.cursors.map((cursor) => cursor.name),
      ]).size,
    );
  });

  it('header carries counts, flags, theme, and colors', () => {
    const state = fullState();
    const bytes = serializeChrome(state);
    const view = new DataView(bytes.buffer);

    expect(view.getUint16(CHROME_HEADER_OFFSETS.selectionCount, true)).toBe(1);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.snapLineCount, true)).toBe(2);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.labelCount, true)).toBe(2);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.cursorCount, true)).toBe(1);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.cornerHandleCount, true)).toBe(
      1,
    );
    expect(view.getUint16(CHROME_HEADER_OFFSETS.pathVertexCount, true)).toBe(2);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.measureLineCount, true)).toBe(
      2,
    );
    expect(
      view.getUint16(CHROME_HEADER_OFFSETS.remoteSelectionCount, true),
    ).toBe(2);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.penGuideCount, true)).toBe(2);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.layoutGridCount, true)).toBe(2);
    expect(
      view.getUint16(CHROME_HEADER_OFFSETS.componentSetOutlineCount, true),
    ).toBe(1);
    // The hover outline's LENGTH rides the header — it is a contour, so the
    // reader cannot know how far to walk from a flag alone.
    expect(view.getUint16(CHROME_HEADER_OFFSETS.hoverVertexCount, true)).toBe(
      3,
    );

    const flags = view.getUint16(CHROME_HEADER_OFFSETS.flags, true);
    expect(flags & CHROME_HEADER_FLAGS.HAS_MARQUEE).toBeTruthy();
    expect(flags & CHROME_HEADER_FLAGS.HAS_HOVER).toBeTruthy();
    expect(
      flags & CHROME_HEADER_FLAGS.HOVER_USES_COMPONENT_ACCENT,
    ).toBeTruthy();

    expect(view.getUint8(CHROME_HEADER_OFFSETS.theme)).toBe(1); // dark
    expect(view.getUint32(CHROME_HEADER_OFFSETS.selectionColor, true)).toBe(
      0x0d99ffff,
    );
    expect(
      view.getUint32(CHROME_HEADER_OFFSETS.componentSelectionColor, true),
    ).toBe(COMPONENT_SELECTION_COLOR);
  });

  it('records appear in wire order and the trailing blob holds label texts then cursor names', () => {
    const state = fullState();
    const bytes = serializeChrome(state);
    const view = new DataView(bytes.buffer);

    // Walk the buffer the way the Rust decoder does.
    let off = CHROME_HEADER_SIZE;

    // Selection record.
    const sel = state.selection[0]!;
    expect(view.getFloat32(off + CHROME_SELECTION_OFFSETS.x, true)).toBe(
      sel.bbox.x,
    );
    expect(view.getFloat32(off + CHROME_SELECTION_OFFSETS.rotation, true)).toBe(
      sel.bbox.rotation,
    );
    // The shear is its own field, distinct from the rotation in magnitude and
    // sign, so a swapped pair of offsets cannot pass.
    expect(view.getFloat32(off + CHROME_SELECTION_OFFSETS.skew, true)).toBe(
      sel.bbox.skew,
    );
    const selFlags = view.getUint8(off + CHROME_SELECTION_OFFSETS.flags);
    expect(
      selFlags & CHROME_SELECTION_FLAGS.USES_COMPONENT_ACCENT,
    ).toBeTruthy();
    expect(selFlags & CHROME_SELECTION_FLAGS.IS_PRIMARY).toBeTruthy();
    expect(selFlags & CHROME_SELECTION_FLAGS.SHOW_HANDLES).toBeTruthy();
    expect(selFlags & CHROME_SELECTION_FLAGS.IS_DROP_TARGET).toBeFalsy();
    expect(view.getUint8(off + CHROME_SELECTION_OFFSETS.handleMask)).toBe(0xff);
    off += CHROME_SELECTION_RECORD_SIZE;

    // Snap line records.
    for (const line of state.snapLines) {
      expect(view.getUint8(off + CHROME_SNAP_LINE_OFFSETS.axis)).toBe(
        line.axis,
      );
      expect(view.getFloat32(off + CHROME_SNAP_LINE_OFFSETS.value, true)).toBe(
        line.value,
      );
      off += CHROME_SNAP_LINE_RECORD_SIZE;
    }

    // Marquee, then the hover contour's vertex records.
    off += CHROME_MARQUEE_RECT_SIZE;
    for (const vertex of state.hover!.contour) {
      expect(view.getFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.ax, true)).toBe(
        vertex.ax,
      );
      expect(view.getFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.ay, true)).toBe(
        vertex.ay,
      );
      expect(view.getFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.inX, true)).toBe(
        vertex.inX,
      );
      expect(
        view.getFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.outY, true),
      ).toBe(vertex.outY);
      const vertexFlags = view.getUint8(
        off + CHROME_HOVER_VERTEX_OFFSETS.flags,
      );
      expect(Boolean(vertexFlags & CHROME_HOVER_VERTEX_FLAGS.HAS_IN)).toBe(
        vertex.hasIn,
      );
      expect(Boolean(vertexFlags & CHROME_HOVER_VERTEX_FLAGS.HAS_OUT)).toBe(
        vertex.hasOut,
      );
      expect(
        Boolean(vertexFlags & CHROME_HOVER_VERTEX_FLAGS.STARTS_SUB_PATH),
      ).toBe(vertex.startsSubPath);
      off += CHROME_HOVER_VERTEX_RECORD_SIZE;
    }

    // Label records — capture byteLens for the blob walk.
    const labelByteLens: number[] = [];
    for (const label of state.labels) {
      const byteLen = view.getUint16(
        off + CHROME_LABEL_OFFSETS.textByteLen,
        true,
      );
      expect(byteLen).toBe(utf8.encode(label.text).length);
      labelByteLens.push(byteLen);
      // The record IS the resolved placement: an anchor on the edge, the
      // readable tangent, the outward normal, and the CSS-px gap.
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.anchorX, true)).toBe(
        label.anchorX,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.anchorY, true)).toBe(
        label.anchorY,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.tangentX, true)).toBe(
        label.tangentX,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.tangentY, true)).toBe(
        label.tangentY,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.normalX, true)).toBe(
        label.normalX,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.normalY, true)).toBe(
        label.normalY,
      );
      expect(view.getFloat32(off + CHROME_LABEL_OFFSETS.gapPx, true)).toBe(
        label.gapPx,
      );
      expect(view.getUint8(off + CHROME_LABEL_OFFSETS.align)).toBe(
        CHROME_LABEL_ALIGNS[label.align],
      );
      expect(view.getUint8(off + CHROME_LABEL_OFFSETS.fitBasedVisibility)).toBe(
        label.fitBasedVisibility ? 1 : 0,
      );
      off += CHROME_LABEL_RECORD_SIZE;
    }

    // Cursor records.
    const cursorByteLens: number[] = [];
    for (const cursor of state.cursors) {
      const byteLen = view.getUint16(
        off + CHROME_CURSOR_OFFSETS.nameByteLen,
        true,
      );
      expect(byteLen).toBe(utf8.encode(cursor.name).length);
      expect(view.getUint32(off + CHROME_CURSOR_OFFSETS.color, true)).toBe(
        cursor.color,
      );
      cursorByteLens.push(byteLen);
      off += CHROME_CURSOR_RECORD_SIZE;
    }

    // Corner-handle records (after cursors, before the blob; no blob content).
    for (const ch of state.cornerHandles) {
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.x, true)).toBe(
        ch.x,
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.y, true)).toBe(
        ch.y,
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.w, true)).toBe(
        ch.w,
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.h, true)).toBe(
        ch.h,
      );
      expect(
        view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.rotation, true),
      ).toBe(ch.rotation);
      expect(
        view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.skew, true),
      ).toBe(ch.skew);
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r0, true)).toBe(
        ch.radii[0],
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r1, true)).toBe(
        ch.radii[1],
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r2, true)).toBe(
        ch.radii[2],
      );
      expect(view.getFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r3, true)).toBe(
        ch.radii[3],
      );
      off += CHROME_CORNER_HANDLE_RECORD_SIZE;
    }

    // Path-vertex records (after corner handles, before the blob; no blob content).
    for (const pv of state.pathVertices) {
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.ax, true)).toBe(
        pv.ax,
      );
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.ay, true)).toBe(
        pv.ay,
      );
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.inX, true)).toBe(
        pv.inX,
      );
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.inY, true)).toBe(
        pv.inY,
      );
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.outX, true)).toBe(
        pv.outX,
      );
      expect(view.getFloat32(off + CHROME_PATH_VERTEX_OFFSETS.outY, true)).toBe(
        pv.outY,
      );
      const pvFlags = view.getUint8(off + CHROME_PATH_VERTEX_OFFSETS.flags);
      expect(Boolean(pvFlags & CHROME_PATH_VERTEX_FLAGS.HAS_IN)).toBe(pv.hasIn);
      expect(Boolean(pvFlags & CHROME_PATH_VERTEX_FLAGS.HAS_OUT)).toBe(
        pv.hasOut,
      );
      off += CHROME_PATH_VERTEX_RECORD_SIZE;
    }

    // Measure-line records (after path vertices, before the blob; no blob content).
    for (const ml of state.measureLines) {
      expect(view.getFloat32(off + CHROME_MEASURE_LINE_OFFSETS.x1, true)).toBe(
        ml.x1,
      );
      expect(view.getFloat32(off + CHROME_MEASURE_LINE_OFFSETS.y1, true)).toBe(
        ml.y1,
      );
      expect(view.getFloat32(off + CHROME_MEASURE_LINE_OFFSETS.x2, true)).toBe(
        ml.x2,
      );
      expect(view.getFloat32(off + CHROME_MEASURE_LINE_OFFSETS.y2, true)).toBe(
        ml.y2,
      );
      const mlFlags = view.getUint8(off + CHROME_MEASURE_LINE_OFFSETS.flags);
      expect(Boolean(mlFlags & CHROME_MEASURE_LINE_FLAGS.START_TICK)).toBe(
        ml.startTick,
      );
      expect(Boolean(mlFlags & CHROME_MEASURE_LINE_FLAGS.END_TICK)).toBe(
        ml.endTick,
      );
      off += CHROME_MEASURE_LINE_RECORD_SIZE;
    }

    // Remote-selection records (after measure lines, before the blob; no blob content).
    for (const remote of state.remoteSelections) {
      expect(
        view.getFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.x, true),
      ).toBe(remote.x);
      expect(
        view.getFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.y, true),
      ).toBe(remote.y);
      expect(
        view.getFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.w, true),
      ).toBe(remote.w);
      expect(
        view.getFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.h, true),
      ).toBe(remote.h);
      expect(
        view.getFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.rotation, true),
      ).toBe(remote.rotation);
      expect(
        view.getUint32(off + CHROME_REMOTE_SELECTION_OFFSETS.color, true),
      ).toBe(remote.color);
      off += CHROME_REMOTE_SELECTION_RECORD_SIZE;
    }

    // Pen-guide records (after remote selections, before the blob; no blob content).
    for (const pen of state.penGuides) {
      expect(view.getFloat32(off + CHROME_PEN_GUIDE_OFFSETS.x1, true)).toBe(
        pen.x1,
      );
      expect(view.getFloat32(off + CHROME_PEN_GUIDE_OFFSETS.y1, true)).toBe(
        pen.y1,
      );
      expect(view.getFloat32(off + CHROME_PEN_GUIDE_OFFSETS.x2, true)).toBe(
        pen.x2,
      );
      expect(view.getFloat32(off + CHROME_PEN_GUIDE_OFFSETS.y2, true)).toBe(
        pen.y2,
      );
      const penFlags = view.getUint8(off + CHROME_PEN_GUIDE_OFFSETS.flags);
      expect(Boolean(penFlags & CHROME_PEN_GUIDE_FLAGS.IS_RUBBER_BAND)).toBe(
        pen.isRubberBand,
      );
      expect(Boolean(penFlags & CHROME_PEN_GUIDE_FLAGS.IS_HINT)).toBe(
        pen.isHint,
      );
      expect(Boolean(penFlags & CHROME_PEN_GUIDE_FLAGS.IS_CONNECT)).toBe(
        pen.isConnect,
      );
      off += CHROME_PEN_GUIDE_RECORD_SIZE;
    }

    // Layout-grid records (APPENDED after pen guides, before the blob; no blob
    // content). This walk proves the appended record group sits at exactly the
    // position the Rust decoder reads it from.
    for (const grid of state.layoutGrids) {
      expect(view.getFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.x, true)).toBe(
        grid.x,
      );
      expect(view.getFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.y, true)).toBe(
        grid.y,
      );
      expect(view.getFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.w, true)).toBe(
        grid.w,
      );
      expect(view.getFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.h, true)).toBe(
        grid.h,
      );
      expect(view.getUint32(off + CHROME_LAYOUT_GRID_OFFSETS.color, true)).toBe(
        grid.color,
      );
      off += CHROME_LAYOUT_GRID_RECORD_SIZE;
    }

    for (const outline of state.componentSetOutlines) {
      expect(
        view.getFloat32(off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.x, true),
      ).toBe(outline.x);
      expect(
        view.getFloat32(off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.y, true),
      ).toBe(outline.y);
      expect(
        view.getFloat32(off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.w, true),
      ).toBe(outline.w);
      expect(
        view.getFloat32(off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.h, true),
      ).toBe(outline.h);
      off += CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE;
    }

    // Trailing blob: label texts then cursor names, in record order.
    const decode = new TextDecoder();
    for (let i = 0; i < state.labels.length; i++) {
      const len = labelByteLens[i]!;
      const slice = bytes.subarray(off, off + len);
      expect(decode.decode(slice)).toBe(state.labels[i]!.text);
      off += len;
    }
    for (let i = 0; i < state.cursors.length; i++) {
      const len = cursorByteLens[i]!;
      const slice = bytes.subarray(off, off + len);
      expect(decode.decode(slice)).toBe(state.cursors[i]!.name);
      off += len;
    }

    // The walk consumed the whole buffer.
    expect(off).toBe(bytes.length);
  });

  it('clears both flags when marquee and hover are absent', () => {
    const state: FlatChromeState = {
      selection: [],
      snapLines: [],
      marquee: null,
      hover: null,
      labels: [],
      cursors: [],
      cornerHandles: [],
      pathVertices: [],
      measureLines: [],
      remoteSelections: [],
      penGuides: [],
      layoutGrids: [],
      autoLayoutMarks: [],
      componentSetOutlines: [],
      selectionColor: 0,
      componentSelectionColor: 0,
      theme: 'light',
    };
    const bytes = serializeChrome(state);
    expect(bytes.length).toBe(CHROME_HEADER_SIZE);
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(CHROME_HEADER_OFFSETS.flags, true)).toBe(0);
    expect(view.getUint8(CHROME_HEADER_OFFSETS.theme)).toBe(0); // light
  });
});

it('writes selected member contours with the hover vertex encoding before the next record', () => {
  const state = fullState();
  const before = serializeChrome(state);
  state.selection[0]!.contour = state.hover!.contour;
  const after = serializeChrome(state);
  const count = state.hover!.contour.length;
  const at = CHROME_HEADER_SIZE + CHROME_SELECTION_RECORD_SIZE;
  const extra = count * CHROME_HOVER_VERTEX_RECORD_SIZE;
  const hoverAt =
    at +
    state.snapLines.length * CHROME_SNAP_LINE_RECORD_SIZE +
    CHROME_MARQUEE_RECT_SIZE;
  expect(
    new DataView(after.buffer).getUint16(
      CHROME_HEADER_SIZE + CHROME_SELECTION_OFFSETS.contourVertexCount,
      true,
    ),
  ).toBe(count);
  expect(after.subarray(at, at + extra)).toEqual(
    before.subarray(hoverAt, hoverAt + extra),
  );
  expect(after.subarray(at + extra)).toEqual(before.subarray(at));
});

describe('auto layout mark transport', () => {
  it('preserves all five kinds, world corners, signed coordinates, RGBA, emphasis and order before the text blob', () => {
    const kinds = [
      'content-dash',
      'gap-band',
      'gap-handle',
      'padding-handle',
      'insertion-slot',
    ] as const;
    const marks = kinds.map((kind, i) => ({
      kind,
      points: [
        { x: -10.5, y: 20 },
        { x: 5, y: -7.25 },
        { x: 9, y: 11 },
        { x: -3, y: 8 },
      ] as const,
      color: i % 2 ? 0xff55aa88 : 0x0d99ffff,
      state: i % 2 ? ('quiet' as const) : ('emphasized' as const),
    }));
    const state = { ...fullState(), autoLayoutMarks: marks };
    const bytes = serializeChrome(state);
    expect(readAutoLayoutMarks(bytes)).toEqual(marks);
    expect(readChromeLabels(bytes).labels).toEqual(state.labels);
    expect(readChromeLabels(bytes).endOffset).toBe(bytes.byteLength);
  });

  it('encodes an empty mark group without disturbing existing chrome', () => {
    const state = { ...fullState(), autoLayoutMarks: [] };
    expect(readAutoLayoutMarks(serializeChrome(state))).toEqual([]);
  });
});

it('accounts for contact payload separately from the line header', () => {
  const state = fullState();
  const original = measureChrome(state);
  state.snapLines[0] = {
    ...state.snapLines[0]!,
    from: 20,
    to: 80,
    contacts: [
      { x: 12.5, y: 20 },
      { x: 12.5, y: 80 },
    ],
  };
  expect(measureChrome(state)).toBe(original + 16);
  const bytes = serializeChrome(state);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = CHROME_HEADER_SIZE + CHROME_SELECTION_RECORD_SIZE;
  expect(view.getUint16(at + CHROME_SNAP_LINE_OFFSETS.contactCount, true)).toBe(
    2,
  );
  expect(view.getFloat32(at + CHROME_SNAP_LINE_OFFSETS.from, true)).toBe(20);
  expect(view.getFloat32(at + CHROME_SNAP_LINE_RECORD_SIZE, true)).toBe(12.5);
  expect(view.getFloat32(at + CHROME_SNAP_LINE_RECORD_SIZE + 4, true)).toBe(20);
  const marquee = at + 2 * CHROME_SNAP_LINE_RECORD_SIZE + 16;
  expect(view.getFloat32(marquee + CHROME_MARQUEE_OFFSETS.x, true)).toBe(5);
});

/** An empty chrome frame: no records of any kind. */
function emptyState(): FlatChromeState {
  return {
    selection: [],
    snapLines: [],
    marquee: null,
    hover: null,
    labels: [],
    cursors: [],
    cornerHandles: [],
    pathVertices: [],
    measureLines: [],
    remoteSelections: [],
    penGuides: [],
    layoutGrids: [],
    autoLayoutMarks: [],
    componentSetOutlines: [],
    selectionColor: 0,
    componentSelectionColor: 0,
    theme: 'light',
  };
}

describe('retired optional chrome records', () => {
  it('never emits the retired overlay flag or record, even from an older JavaScript caller', () => {
    const oldState = {
      ...emptyState(),
      focusDim: { x: 1, y: 2, w: 3, h: 4, rotation: 0, skew: 0, alpha: 0.55 },
    };
    const bytes = serializeChrome(oldState);
    expect(
      new DataView(bytes.buffer).getUint16(CHROME_HEADER_OFFSETS.flags, true) &
        CHROME_HEADER_FLAGS.HAS_FOCUS_DIM,
    ).toBe(0);
    expect(bytes).toEqual(serializeChrome(emptyState()));
  });
});

it('writes the shared frame growth clock and unrounded linked quad before the text blob', async () => {
  const { readFileSync } = await import('node:fs');
  const state = fullState();
  const fixture = readFileSync(
    '../render-core/tests/fixtures/animations/frame-growth.bin',
  );
  const quad = [
    242.123456789, 126, 284, 128, 296.313579103, 198.420019, 249.500001,
    195.234567891,
  ] as const;
  state.sceneReveals = [
    {
      id: 2,
      clip: 1,
      opacity: 1,
      heightTransition: {
        generation: 1,
        fromHeight: 25.125,
        toHeight: 80.875,
        elapsedMs: 0,
        durationMs: 300,
      },
    },
  ];
  state.animations = [
    {
      id: 'outline',
      instanceId: 7,
      generation: 1,
      clipId: 1,
      elapsedMs: 0,
      placement: { kind: 'world', quad },
      growthWireId: 2,
      tints: [0x28fd88ff],
      reducedMotion: false,
    },
  ];
  const view = new DataView(new ArrayBuffer(measureChrome(state)));
  expect(encodeChrome(view, 0, state)).toBe(view.byteLength);
  // The fixture's header is empty except for this track and instance.
  // Locate the first scene reveal in the mixed chrome from its complete wire suffix.
  const tail = Array.from(fixture.subarray(CHROME_HEADER_SIZE));
  const bytes = Array.from(new Uint8Array(view.buffer));
  expect(Buffer.from(bytes).includes(Buffer.from(tail))).toBe(true);
  expect(
    view.getUint16(CHROME_HEADER_OFFSETS.flags, true) &
      CHROME_HEADER_FLAGS.HAS_FRAME_GROWTH,
  ).toBeTruthy();
});

it('clamps frame growth to the decoder limit instead of failing the frame', async () => {
  const { MAX_FRAME_GROWTH_TRACKS } = await import(
    '../../../src/render-core/animations/types'
  );
  const reveal = (id: number) => ({
    id,
    clip: 1,
    opacity: 1,
    heightTransition: {
      generation: id,
      fromHeight: 10,
      toHeight: 20,
      elapsedMs: 0,
      durationMs: 300,
    },
  });
  const rows = Array.from({ length: MAX_FRAME_GROWTH_TRACKS + 8 }, (_, i) =>
    reveal(i + 1),
  );
  const over = { ...fullState(), sceneReveals: rows };
  const limit = {
    ...fullState(),
    sceneReveals: [
      ...rows.slice(0, MAX_FRAME_GROWTH_TRACKS),
      // Untracked reveals still travel; only their height tracks are dropped.
      ...rows.slice(MAX_FRAME_GROWTH_TRACKS).map(({ heightTransition: _, ...rest }) => rest),
    ],
  };
  const view = new DataView(new ArrayBuffer(measureChrome(over)));
  expect(encodeChrome(view, 0, over)).toBe(view.byteLength);
  expect(serializeChrome(over)).toEqual(serializeChrome(limit));
});
