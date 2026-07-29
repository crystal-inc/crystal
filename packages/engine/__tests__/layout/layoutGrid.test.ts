import { describe, it, expect } from 'vitest';
import { computeGridLines, getNodeLayoutGrids } from '../../src/layout/layoutGrid';
import type { LayoutGrid } from '../../src/nodes/types';
import { createNode } from '../../src/nodes/factory';
import { BLACK } from '@repo/paint';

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

describe('computeGridLines — stretch columns', () => {
  it('distributes count bands across (width - 2*margin) with gutter between', () => {
    const g = grid({ pattern: 'columns', count: 12, gutter: 20, margin: 16, alignment: 'stretch' });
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

describe('computeGridLines — fixed-size min-aligned columns', () => {
  it('places count fixed-size bands packed against the start, respecting margin + gutter', () => {
    const g = grid({ pattern: 'columns', count: 3, size: 100, gutter: 10, margin: 8, alignment: 'min' });
    const { bands } = computeGridLines(g, { width: 1000, height: 500 });
    expect(bands).toEqual([
      { start: 8, length: 100 },
      { start: 118, length: 100 },
      { start: 228, length: 100 },
    ]);
  });

  it('max-aligned packs the fixed-size block against the end (inside margin)', () => {
    const g = grid({ pattern: 'columns', count: 2, size: 100, gutter: 10, margin: 8, alignment: 'max' });
    const { bands } = computeGridLines(g, { width: 500, height: 500 });
    // block = 2*100 + 10 = 210; blockStart = 500 - 8 - 210 = 282.
    expect(bands).toEqual([
      { start: 282, length: 100 },
      { start: 392, length: 100 },
    ]);
    // The last band ends at width - margin.
    expect(bands[1]!.start + bands[1]!.length).toBe(500 - 8);
  });

  it('center-aligned centers the fixed-size block, ignoring margin', () => {
    const g = grid({ pattern: 'columns', count: 2, size: 100, gutter: 20, margin: 999, alignment: 'center' });
    const { bands } = computeGridLines(g, { width: 400, height: 500 });
    // block = 2*100 + 20 = 220; blockStart = (400 - 220)/2 = 90 (margin ignored).
    expect(bands[0]!.start).toBe(90);
    expect(bands[1]!.start).toBe(210);
  });
});

describe('computeGridLines — rows use the y axis', () => {
  it('a rows grid produces y-axis bands against the frame height', () => {
    const g = grid({ pattern: 'rows', count: 2, size: 50, gutter: 0, margin: 0, alignment: 'min' });
    const { axis, bands } = computeGridLines(g, { width: 300, height: 400 });
    expect(axis).toBe('y');
    expect(bands).toEqual([
      { start: 0, length: 50 },
      { start: 50, length: 50 },
    ]);
  });
});

describe('computeGridLines — grid pattern (both axes)', () => {
  it('tiles repeating square cells of size across both width and height', () => {
    const g = grid({ pattern: 'grid', size: 20 });
    const { axis, bands, crossBands } = computeGridLines(g, { width: 100, height: 60 });
    expect(axis).toBe('both');
    // x cells: 0,20,40,60,80 (5 full cells across 100).
    expect(bands.map((b) => b.start)).toEqual([0, 20, 40, 60, 80]);
    expect(bands.every((b) => b.length === 20)).toBe(true);
    // y cells: 0,20,40 (3 full cells across 60).
    expect(crossBands!.map((b) => b.start)).toEqual([0, 20, 40]);
  });

  it('clips the last cell to the frame edge when the extent is not a multiple of size', () => {
    const g = grid({ pattern: 'grid', size: 20 });
    const { bands } = computeGridLines(g, { width: 50, height: 50 });
    // cells at 0,20,40; the last (40) is clipped to length 10.
    expect(bands).toEqual([
      { start: 0, length: 20 },
      { start: 20, length: 20 },
      { start: 40, length: 10 },
    ]);
  });

  it('ignores count/gutter/margin/alignment for the grid pattern', () => {
    const g = grid({ pattern: 'grid', size: 25, count: 0, gutter: 999, margin: 999, alignment: 'stretch' });
    const { bands } = computeGridLines(g, { width: 50, height: 25 });
    expect(bands).toEqual([
      { start: 0, length: 25 },
      { start: 25, length: 25 },
    ]);
  });
});

describe('computeGridLines — guards', () => {
  it('count === 0 yields no bands (columns/rows)', () => {
    expect(computeGridLines(grid({ pattern: 'columns', count: 0 }), { width: 500, height: 500 }).bands).toEqual([]);
    expect(computeGridLines(grid({ pattern: 'rows', count: 0 }), { width: 500, height: 500 }).bands).toEqual([]);
  });

  it('size === 0 yields no bands for fixed-size columns and the grid pattern', () => {
    expect(
      computeGridLines(grid({ pattern: 'columns', size: 0, alignment: 'min' }), { width: 500, height: 500 }).bands,
    ).toEqual([]);
    const gridZero = computeGridLines(grid({ pattern: 'grid', size: 0 }), { width: 500, height: 500 });
    expect(gridZero.bands).toEqual([]);
    expect(gridZero.crossBands).toEqual([]);
  });

  it('stretch clamps a degenerate band length to >= 0 (never negative)', () => {
    // margins + gutters exceed the extent → band length clamps to 0, still count bands.
    const g = grid({ pattern: 'columns', count: 4, gutter: 100, margin: 100, alignment: 'stretch' });
    const { bands } = computeGridLines(g, { width: 200, height: 500 });
    expect(bands).toHaveLength(4);
    expect(bands.every((b) => b.length >= 0)).toBe(true);
  });
});

describe('getNodeLayoutGrids', () => {
  it('returns [] when the component is absent', () => {
    const node = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(getNodeLayoutGrids(node)).toEqual([]);
  });

  it('returns a FRESH array copy of the stored grids', () => {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      layoutGrids: { grids: [grid({ pattern: 'columns', color: BLACK })] },
    });
    const out = getNodeLayoutGrids(node);
    expect(out).toHaveLength(1);
    expect(out[0]!.pattern).toBe('columns');
    // Fresh array — mutating it does not touch the stored component.
    out.push(grid({}));
    expect(node.components.layoutGrids!.grids).toHaveLength(1);
  });

  it('returns an INDEPENDENT copy — mutating a returned grid (or its color) never leaks into the store', () => {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      layoutGrids: { grids: [grid({ pattern: 'columns', count: 12 })] },
    });
    const out = getNodeLayoutGrids(node);
    out[0]!.count = 3;
    out[0]!.color.r = 0.5;

    const stored = node.components.layoutGrids!.grids[0]!;
    expect(stored.count).toBe(12);
    expect(stored.color.r).toBe(1);
  });
});
