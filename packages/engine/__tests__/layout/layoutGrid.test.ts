import { describe, it, expect } from 'vitest';
import {
  computeGridLines,
  getNodeLayoutGrids,
} from '../../src/layout/layoutGrid';
import type { LayoutGrid } from '../../src/nodes/types';
import { createNode } from '../../src/nodes/factory';

const RED = { r: 1, g: 0, b: 0, a: 0.1 };

function grid(partial: Partial<LayoutGrid>): LayoutGrid {
  return {
    pattern: 'columns',
    visible: true,
    color: RED,
    count: 12,
    size: 80,
    gutter: 20,
    margin: 16,
    alignment: 'stretch',
    ...partial,
  };
}

describe('computeGridLines: stretch columns', () => {
  it('distributes count bands across (width - 2*margin) with gutter between', () => {
    const g = grid({
      pattern: 'columns',
      count: 12,
      gutter: 20,
      margin: 16,
      alignment: 'stretch',
    });
    const { axis, bands } = computeGridLines(g, { width: 1000, height: 500 });
    expect(axis).toBe('x');
    expect(bands).toHaveLength(12);

    // available = 1000 - 32 = 968; gutters = 20*11 = 220; band = (968-220)/12 = 62.333…
    const bandLength = (968 - 220) / 12;
    expect(bands[0]!.start).toBe(16);
    expect(bands[0]!.length).toBeCloseTo(bandLength, 6);
    // The stride between successive band starts is bandLength + gutter.
    expect(bands[1]!.start).toBeCloseTo(16 + bandLength + 20, 6);
    // The last band ends exactly at width - margin (both margins fixed).
    const last = bands[11]!;
    expect(last.start + last.length).toBeCloseTo(1000 - 16, 6);
  });
});

describe('computeGridLines: fixed-size alignment', () => {
  it('places count fixed-size bands packed against the start, respecting margin + gutter', () => {
    const g = grid({
      pattern: 'columns',
      count: 3,
      size: 100,
      gutter: 10,
      margin: 8,
      alignment: 'min',
    });
    const { bands } = computeGridLines(g, { width: 1000, height: 500 });
    expect(bands).toEqual([
      { start: 8, length: 100 },
      { start: 118, length: 100 },
      { start: 228, length: 100 },
    ]);
  });

  it('packs max-aligned rows against the height end inside the margin', () => {
    const g = grid({
      pattern: 'rows',
      count: 2,
      size: 100,
      gutter: 10,
      margin: 8,
      alignment: 'max',
    });
    const { axis, bands } = computeGridLines(g, { width: 300, height: 500 });
    expect(axis).toBe('y');
    expect(bands).toEqual([
      { start: 282, length: 100 },
      { start: 392, length: 100 },
    ]);
    expect(bands[1]!.start + bands[1]!.length).toBe(500 - 8);
  });

  it('center-aligned centers the fixed-size block, ignoring margin', () => {
    const g = grid({
      pattern: 'columns',
      count: 2,
      size: 100,
      gutter: 20,
      margin: 999,
      alignment: 'center',
    });
    const { bands } = computeGridLines(g, { width: 400, height: 500 });
    // block = 2*100 + 20 = 220; blockStart = (400 - 220)/2 = 90 (margin ignored).
    expect(bands[0]!.start).toBe(90);
    expect(bands[1]!.start).toBe(210);
  });
});

describe('computeGridLines: grid pattern (both axes)', () => {
  it('tiles both axes and clips the last square regardless of band configuration', () => {
    const g = grid({
      pattern: 'grid',
      size: 20,
      count: 0,
      gutter: 999,
      margin: 999,
      alignment: 'stretch',
    });
    const { axis, bands, crossBands } = computeGridLines(g, {
      width: 50,
      height: 65,
    });

    expect(axis).toBe('both');
    expect(bands).toEqual([
      { start: 0, length: 20 },
      { start: 20, length: 20 },
      { start: 40, length: 10 },
    ]);
    expect(crossBands).toEqual([
      { start: 0, length: 20 },
      { start: 20, length: 20 },
      { start: 40, length: 20 },
      { start: 60, length: 5 },
    ]);
  });
});

describe('computeGridLines: guards', () => {
  it('count === 0 yields no bands (columns/rows)', () => {
    expect(
      computeGridLines(grid({ pattern: 'columns', count: 0 }), {
        width: 500,
        height: 500,
      }).bands,
    ).toEqual([]);
    expect(
      computeGridLines(grid({ pattern: 'rows', count: 0 }), {
        width: 500,
        height: 500,
      }).bands,
    ).toEqual([]);
  });

  it('size === 0 yields no bands for fixed-size columns and the grid pattern', () => {
    expect(
      computeGridLines(
        grid({ pattern: 'columns', size: 0, alignment: 'min' }),
        { width: 500, height: 500 },
      ).bands,
    ).toEqual([]);
    const gridZero = computeGridLines(grid({ pattern: 'grid', size: 0 }), {
      width: 500,
      height: 500,
    });
    expect(gridZero.bands).toEqual([]);
    expect(gridZero.crossBands).toEqual([]);
  });

  it('gives cells too many to list as the area they fill', () => {
    const cells = (width: number, height: number, size: number) =>
      computeGridLines(grid({ pattern: 'grid', size }), { width, height });

    const listed = cells(65_535, 8, 1);
    expect(listed.bands).toHaveLength(65_535);
    expect(listed.crossBands).toHaveLength(8);
    expect(cells(1440, 900, 1e-9)).toEqual({
      axis: 'both',
      bands: [{ start: 0, length: 1440 }],
      crossBands: [{ start: 0, length: 900 }],
    });
    expect(cells(1_000_000, 8, 1)).toEqual({
      axis: 'both',
      bands: [{ start: 0, length: 1_000_000 }],
      crossBands: listed.crossBands,
    });
  });

  it.each(['min', 'max', 'center'] as const)(
    'keeps the bands of an endless count that reach into the frame (%s)',
    (alignment) => {
      const frame = { width: 1440, height: 900 };
      const columns = { size: 60, gutter: 20, margin: 30, alignment };
      const shown = (count: number) =>
        computeGridLines(grid({ ...columns, count }), frame)
          .bands.filter(({ start }) => start > -60 && start < 1440)
          .map(({ start, length }) => [Math.round(start), length]);
      // An even count keeps the centred block where the even endless one is.
      const { bands } = computeGridLines(
        grid({ ...columns, count: 2 ** 31 }),
        frame,
      );
      expect(shown(2 ** 31)).toEqual(shown(1000));
      expect(bands.length).toBeLessThanOrEqual(1440 / 80 + 2);
    },
  );

  it('stretches an endless count over the area only without gutters', () => {
    const stretched = (gutter: number) =>
      computeGridLines(grid({ count: 2 ** 31, gutter, margin: 20 }), {
        width: 1440,
        height: 900,
      }).bands;
    expect(stretched(0)).toEqual([{ start: 20, length: 1400 }]);
    expect(stretched(20)).toEqual([]);
  });

  it('stretch clamps a degenerate band length to >= 0 (never negative)', () => {
    // margins + gutters exceed the extent → band length clamps to 0, still count bands.
    const g = grid({
      pattern: 'columns',
      count: 4,
      gutter: 100,
      margin: 100,
      alignment: 'stretch',
    });
    const { bands } = computeGridLines(g, { width: 200, height: 500 });
    expect(bands).toHaveLength(4);
    expect(bands.map(({ length }) => length)).toEqual([0, 0, 0, 0]);
  });
});

describe('getNodeLayoutGrids', () => {
  it('returns [] when the component is absent', () => {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(getNodeLayoutGrids(node)).toEqual([]);
  });

  it('returns detached arrays, grid records and colors', () => {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      layoutGrids: { grids: [grid({ pattern: 'columns', count: 12 })] },
    });
    const out = getNodeLayoutGrids(node);
    expect(out).toHaveLength(1);
    expect(out[0]!.pattern).toBe('columns');
    out.push(grid({ pattern: 'rows' }));
    out[0]!.count = 3;
    out[0]!.color.r = 0.5;

    const storedGrids = node.components.layoutGrids!.grids;
    expect(storedGrids).toHaveLength(1);
    const stored = storedGrids[0]!;
    expect(stored.count).toBe(12);
    expect(stored.color.r).toBe(1);
  });
});
