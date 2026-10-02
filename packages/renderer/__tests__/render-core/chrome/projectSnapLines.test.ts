import { describe, expect, it } from 'vitest';
import type { SnapLine } from '@repo/engine/snapping';
import { projectSnapLines } from '../../../src/render-core/chrome/projectSnapLines';

const line = (from: number, to: number, sourceId: string): SnapLine => ({
  axis: 'x',
  value: 10,
  from,
  to,
  sourceId,
  contacts: [
    { x: 10, y: 30 },
    { x: 10, y: 60 },
  ],
});

describe('projectSnapLines visible union', () => {
  it('joins overlapping and touching ranges from unsorted sources without mutating input', () => {
    const guides = [line(50, 80, 'a'), line(0, 50, 'b'), line(20, 40, 'c')];
    const before = structuredClone(guides);
    expect(projectSnapLines(guides)).toEqual([
      {
        axis: 0,
        value: 10,
        from: 0,
        to: 80,
        contacts: [
          { x: 10, y: 30 },
          { x: 10, y: 60 },
        ],
      },
    ]);
    expect(guides).toEqual(before);
  });

  it('keeps gaps between separate ranges, including a reversed segment', () => {
    const projected = projectSnapLines([line(0, 10, 'a'), line(40, 20, 'b')]);
    expect(projected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: 0, to: 10 },
      { from: 20, to: 40 },
    ]);
  });

  it('keeps distinct axes and coordinates and every unique contact', () => {
    const first = line(0, 80, 'a');
    const next = {
      ...line(20, 90, 'b'),
      contacts: [
        { x: 10, y: 60 },
        { x: 10, y: 70 },
      ],
    };
    const projected = projectSnapLines([
      first,
      next,
      { ...first, axis: 'y' },
      { ...first, value: 11 },
    ]);
    expect(projected).toHaveLength(3);
    expect(projected[0]?.contacts).toEqual([
      { x: 10, y: 30 },
      { x: 10, y: 60 },
      { x: 10, y: 70 },
    ]);
    expect(projected[1]).toMatchObject({ axis: 1, value: 10 });
    expect(projected[2]).toMatchObject({ axis: 0, value: 11 });
    expect(projectSnapLines([])).toEqual([]);
  });
});
