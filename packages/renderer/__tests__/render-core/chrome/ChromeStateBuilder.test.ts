import { CHROME_HEADER_SIZE } from '../../../src/render-core/generated/deltaLayoutV2';
import { serializeChrome } from '../../../src/render-core/chrome/encodeChrome';
import {
  readAutoLayoutMarks,
  readChromeLabels,
} from './invariants/_chromeWireReader';
import { describe, it, expect } from 'vitest';
import { buildChromeState } from '../../../src/render-core/chrome/ChromeStateBuilder';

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

  it('maps mixed snap guide axes without rounding fractional coordinates', () => {
    // The guides a real edge/center gesture produces (computeSnap output):
    // a vertical edge guide, a vertical center guide, a horizontal edge guide.
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [
        {
          axis: 'x',
          value: 150.5,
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
      theme: 'dark',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state.theme).toBe('dark');
    expect(state.snapLines).toEqual([
      { axis: 0, value: 150.5, from: 0, to: 500, contacts: [] },
      { axis: 0, value: 50, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 100, from: 0, to: 500, contacts: [] },
    ]);
  });

  it('keeps every absent overlay empty in the initial chrome frame', () => {
    const state = buildChromeState({
      selection: null,
      hover: null,
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      componentSelectionColor: 0,
    });
    expect(state).toMatchObject({
      selection: [],
      hover: null,
      labels: [],
      cursors: [],
      cornerHandles: [],
      marquee: null,
      measureLines: [],
      penGuides: [],
      remoteSelections: [],
    });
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
