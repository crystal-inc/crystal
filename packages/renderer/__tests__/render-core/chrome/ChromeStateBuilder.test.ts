import { CHROME_HEADER_SIZE } from '../../../src/render-core/generated/deltaLayoutV2';
import { serializeChrome } from '../../../src/render-core/chrome/encodeChrome';
import {
  readAutoLayoutMarks,
  readChromeLabels,
} from './invariants/_chromeWireReader';
import { describe, it, expect } from 'vitest';
import { buildChromeState } from '../../../src/render-core/chrome/ChromeStateBuilder';
import type { FlatChromeLabel } from '../../../src/render-core/chrome/encodeChrome';

describe('buildChromeState', () => {
  it('normalizes a marquee drag (start/current corners) into x,y,w,h', () => {
    // current is up-left of start → x,y take the min, w,h the absolute span.
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: { startX: 100, startY: 80, currentX: 40, currentY: 30 },
      snapLines: [],
      theme: 'light',
      selectionColor: 0x0d99ffff,
      componentSelectionColor: 0x7b61ffff,
    });
    expect(state.marquee).toEqual({ x: 40, y: 30, w: 60, h: 50 });
  });

  it('maps engine snap-line axes (x/y) to wire axes (0/1)', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [
        {
          axis: 'x',
          value: 12.5,
          sourceId: 'a',
          from: 0,
          to: 500,
          contacts: [],
        },
        { axis: 'y', value: 42, sourceId: 'b', from: 0, to: 500, contacts: [] },
      ],
      theme: 'dark',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.snapLines).toEqual([
      { axis: 0, value: 12.5, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 42, from: 0, to: 500, contacts: [] },
    ]);
    expect(state.theme).toBe('dark');
  });

  it('forwards edge + center snap guides (7c.1 object snapping) onto the wire', () => {
    // The guides a real edge/center gesture produces (computeSnap output):
    // a vertical edge guide, a vertical center guide, a horizontal edge guide.
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [
        {
          axis: 'x',
          value: 150,
          sourceId: 's1',
          from: 0,
          to: 500,
          contacts: [],
        }, // edge↔edge
        {
          axis: 'x',
          value: 50,
          sourceId: 's1',
          from: 0,
          to: 500,
          contacts: [],
        }, // center↔center
        {
          axis: 'y',
          value: 100,
          sourceId: 's2',
          from: 0,
          to: 500,
          contacts: [],
        }, // edge↔edge (other axis)
      ],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.snapLines).toEqual([
      { axis: 0, value: 150, from: 0, to: 500, contacts: [] },
      { axis: 0, value: 50, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 100, from: 0, to: 500, contacts: [] },
    ]);
  });

  it('leaves selection/hover/labels/cursors empty when nothing is selected', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.selection).toEqual([]);
    expect(state.hover).toBeNull();
    expect(state.labels).toEqual([]);
    expect(state.cursors).toEqual([]);
    expect(state.cornerHandles).toEqual([]);
    expect(state.marquee).toBeNull();
  });

  it('defaults cornerHandles to empty when the input is omitted', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.cornerHandles).toEqual([]);
  });

  it('forwards precomputed corner-radius handles onto the state', () => {
    const cornerHandles = [
      {
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        rotation: 0,
        skew: 0,
        radii: [4, 8, 12, 16] as [number, number, number, number],
      },
    ];
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      cornerHandles,
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.cornerHandles).toEqual(cornerHandles);
  });

  it('defaults measureLines to empty when the input is omitted', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.measureLines).toEqual([]);
  });

  it('defaults penGuides to empty when the input is omitted', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.penGuides).toEqual([]);
  });

  it('forwards pen-creation guides (rubber band + hint/connect) onto the wire', () => {
    const penGuides = [
      {
        x1: 10,
        y1: 10,
        x2: 50,
        y2: 50,
        isRubberBand: true,
        isHint: false,
        isConnect: false,
      },
      {
        x1: 50,
        y1: 50,
        x2: 0,
        y2: 0,
        isRubberBand: false,
        isHint: true,
        isConnect: true,
      },
    ];
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      penGuides,
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.penGuides).toEqual(penGuides);
  });

  it('forwards measurement segments and appends the red number labels', () => {
    const measureLines = [
      { x1: 50, y1: 60, x2: 150, y2: 60, startTick: true, endTick: true },
    ];
    const measureLabels: FlatChromeLabel[] = [
      {
        anchorX: 100,
        anchorY: 60,
        tangentX: 1,
        tangentY: 0,
        normalX: 0,
        normalY: -1,
        gapPx: 6,
        fontSize: 11,
        color: 0xff0000ff,
        align: 'start',
        text: '100',
      },
    ];
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      measureLines,
      measureLabels,
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.measureLines).toEqual(measureLines);
    // The red numbers ride the labels array (same draw path).
    expect(state.labels).toEqual(measureLabels);
  });

  it('forwards precomputed selection records and appends the size badge as a label', () => {
    const selRecord = {
      bbox: { x: 10, y: 20, w: 100, h: 50, rotation: 0, skew: 0 },
      usesComponentAccent: false,
      isPrimary: true,
      showHandles: true,
      isDropTarget: false,
      handleMask: 0xff,
    };
    const sizeBadge: FlatChromeLabel = {
      // The badge rides the bottom edge of the box above: anchored at its
      // centre, reading left-to-right, lifted DOWN-screen (outward normal +y).
      anchorX: 60,
      anchorY: 70,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: 1,
      gapPx: 8,
      // The two metrics the size badge is specified with — 8 CSS px of
      // clearance and a 10 CSS px face. A fixture standing for a value the
      // producer never emits reads as a claim about the product.
      fontSize: 10,
      color: 0xffffffff,
      align: 'center',
      text: '100 × 50',
    };
    const state = buildChromeState({
      selection: { selection: [selRecord], sizeBadges: [sizeBadge] },
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0x0d99ffff,
      componentSelectionColor: 0x7b61ffff,
    });
    expect(state.selection).toEqual([selRecord]);
    expect(state.labels).toEqual([sizeBadge]);
  });

  it('forwards selection records with no size badges', () => {
    const selRecord = {
      bbox: { x: 0, y: 0, w: 400, h: 400, rotation: 0, skew: 0 },
      usesComponentAccent: false,
      isPrimary: false,
      showHandles: false,
      isDropTarget: true,
      handleMask: 0,
    };
    const state = buildChromeState({
      selection: { selection: [selRecord], sizeBadges: [] },
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.selection).toEqual([selRecord]);
    expect(state.labels).toEqual([]);
  });

  it('forwards a precomputed hover contour onto the state', () => {
    const hover = {
      contour: [
        {
          ax: 5,
          ay: 7,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
          hasIn: false,
          hasOut: false,
          startsSubPath: true,
        },
        {
          ax: 85,
          ay: 47,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
          hasIn: false,
          hasOut: false,
          startsSubPath: false,
        },
      ],
      usesComponentAccent: false,
    };
    const state = buildChromeState({
      selection: null,
      hover,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0x0d99ffff,
      componentSelectionColor: 0x7b61ffff,
    });
    expect(state.hover).toEqual(hover);
  });

  it('forwards a curved hover contour without resolving it to points', () => {
    const hover = {
      contour: [
        {
          ax: 100,
          ay: 100,
          inX: 90,
          inY: 100,
          outX: 110,
          outY: 100,
          hasIn: true,
          hasOut: true,
          startsSubPath: true,
        },
      ],
      usesComponentAccent: true,
    };
    const state = buildChromeState({
      selection: { selection: [], sizeBadges: [] },
      hover,
      marquee: null,
      snapLines: [],
      theme: 'dark',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.hover).toEqual(hover);
  });

  it('defaults remoteCursors + remoteSelections to empty when omitted', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.cursors).toEqual([]);
    expect(state.remoteSelections).toEqual([]);
  });

  it('forwards eased remote cursors onto the cursors wire array', () => {
    // The interpolator hands the builder already-eased world positions; the
    // builder is a pure transform (no easing of its own).
    const remoteCursors = [
      { x: 60.5, y: 90.25, color: 0xff6b00ff, name: 'Ann' },
      { x: 120, y: 40, color: 0x0d99ffff, name: 'Bob' },
    ];
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      remoteCursors,
      theme: 'dark',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.cursors).toEqual(remoteCursors);
  });

  it('forwards remote selection boxes (each in their own color) onto the wire', () => {
    const remoteSelections = [
      { x: 10, y: 20, w: 64, h: 40, rotation: 0, color: 0xff6b00ff },
      { x: 90, y: 100, w: 50, h: 30, rotation: 0.52, color: 0x0d99ffff },
    ];
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      remoteSelections,
      theme: 'dark',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.remoteSelections).toEqual(remoteSelections);
  });

  it('forwards persistent Component Set outlines independently of selection', () => {
    const outlines = [{ x: 10, y: 20, w: 300, h: 180 }];
    const state = buildChromeState({
      selection: null,
      hover: null,
      autoLayoutMarks: [],
      componentSetOutlines: outlines,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });

    expect(state.componentSetOutlines).toEqual(outlines);
  });
});

it('keeps signed spacing and Auto text in the shared label channel alongside marks', () => {
  const state = buildChromeState({
    selection: null,
    hover: null,
    marquee: null,
    snapLines: [],
    theme: 'light',
    selectionColor: 0x0d99ffff,
    componentSelectionColor: 0x7b61ffff,
    autoLayoutMarks: [
      {
        kind: 'gap-handle',
        state: 'emphasized',
        color: 0xff55aaff,
        points: [
          { x: 10, y: 20 },
          { x: 10, y: 40 },
          { x: 10, y: 20 },
          { x: 10, y: 40 },
        ],
      },
    ],
    autoLayoutLabels: ['-8', 'Auto'].map((text) => ({
      anchorX: 10,
      anchorY: 30,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: 1,
      gapPx: 4,
      fontSize: 11,
      color: 0xff55aaff,
      align: 'center',
      text,
    })),
  });
  const bytes = serializeChrome(state);
  expect(readAutoLayoutMarks(bytes)).toEqual(state.autoLayoutMarks);
  expect(readChromeLabels(bytes).labels.map((label) => label.text)).toEqual([
    '-8',
    'Auto',
  ]);
});

it('keeps bounded segments and deduplicates real contact points', () => {
  const state = buildChromeState({
    selection: null,
    hover: null,
    marquee: null,
    snapLines: [
      {
        axis: 'x',
        value: 10,
        sourceId: 'frame',
        from: 20,
        to: 80,
        contacts: [
          { x: 10, y: 20 },
          { x: 10, y: 20 },
          { x: 10, y: 80 },
        ],
      },
    ],
    theme: 'light',
    selectionColor: 0,
    componentSelectionColor: 0,
  });
  expect(state.snapLines).toEqual([
    {
      axis: 0,
      value: 10,
      from: 20,
      to: 80,
      contacts: [
        { x: 10, y: 20 },
        { x: 10, y: 80 },
      ],
    },
  ]);
});

it('sends shared snap geometry once while preserving all source relationships', async () => {
  const { SnapTargetIndex } = await import('@repo/engine/snapping');
  const targets = Array.from({ length: 1000 }, (_, i) => ({
    id: `target-${i}`,
    kind: 'object' as const,
    bounds: { x: 100 + i * 40, y: 20, width: 20, height: 20 },
  }));
  const result = new SnapTargetIndex(targets).compute(
    { x: 20, y: 21, width: 20, height: 20 },
    5,
  );
  const state = buildChromeState({
    selection: null,
    hover: null,
    marquee: null,
    snapLines: result.guides,
    theme: 'dark',
    selectionColor: 0,
    componentSelectionColor: 0,
  });
  expect(result.y).toBe(20);
  expect(result.guides).toHaveLength(3000);
  expect(new Set(result.guides.map((line) => line.sourceId)).size).toBe(1000);
  expect(state.snapLines).toHaveLength(3);
  for (const line of state.snapLines) {
    expect(line.axis).toBe(1);
    expect(line.from).toBe(20);
    expect(line.to).toBe(40080);
    expect(line.contacts).toEqual([
      { x: 20, y: line.value },
      { x: 40, y: line.value },
    ]);
  }
  expect(serializeChrome(state).byteLength).toBe(CHROME_HEADER_SIZE + 96);
});
