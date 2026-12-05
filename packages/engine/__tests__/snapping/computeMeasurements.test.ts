import { describe, expect, it } from 'vitest';
import { computeMeasurements } from '../../src/snapping/computeMeasurements';
import type { SnapTarget } from '../../src/snapping/types';

const target = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): SnapTarget => ({
  kind: 'object',
  id,
  bounds: { x, y, width, height },
});

describe('computeMeasurements', () => {
  it('returns nothing with no targets', () => {
    expect(
      computeMeasurements({ x: 0, y: 0, width: 10, height: 10 }, []),
    ).toEqual([]);
  });

  it('measures the nearest overlapping sibling on each of the four sides', () => {
    const moving = { x: 100, y: 100, width: 50, height: 50 };
    const targets = [
      target('far-left', 0, 110, 20, 30),
      target('left', 20, 110, 50, 30),
      target('right', 180, 100, 20, 50),
      target('above', 100, 0, 50, 40),
      target('below', 100, 200, 50, 30),
      target('closer-but-disjoint', 70, 200, 20, 40),
    ];

    const measurements = computeMeasurements(moving, targets);
    expect(measurements).toHaveLength(4);
    expect(measurements).toEqual(
      expect.arrayContaining([
        {
          side: 'left',
          x1: 70,
          y1: 125,
          x2: 100,
          y2: 125,
          distance: 30,
          targetId: 'left',
        },
        {
          side: 'right',
          x1: 150,
          y1: 125,
          x2: 180,
          y2: 125,
          distance: 30,
          targetId: 'right',
        },
        {
          side: 'top',
          x1: 125,
          y1: 40,
          x2: 125,
          y2: 100,
          distance: 60,
          targetId: 'above',
        },
        {
          side: 'bottom',
          x1: 125,
          y1: 150,
          x2: 125,
          y2: 200,
          distance: 50,
          targetId: 'below',
        },
      ]),
    );
  });

  it('measures the inner edges of the parent rather than the flush sibling', () => {
    const moving = { x: 100, y: 50, width: 100, height: 100 };
    const targets = [
      target('flush', 50, 50, 50, 100),
      target('parent', 0, 0, 350, 300),
    ];

    const measurements = computeMeasurements(moving, targets);
    expect(measurements).toHaveLength(4);
    expect(measurements).toEqual(
      expect.arrayContaining([
        {
          side: 'left',
          x1: 0,
          y1: 100,
          x2: 100,
          y2: 100,
          distance: 100,
          targetId: 'parent',
        },
        {
          side: 'right',
          x1: 200,
          y1: 100,
          x2: 350,
          y2: 100,
          distance: 150,
          targetId: 'parent',
        },
        {
          side: 'top',
          x1: 150,
          y1: 0,
          x2: 150,
          y2: 50,
          distance: 50,
          targetId: 'parent',
        },
        {
          side: 'bottom',
          x1: 150,
          y1: 150,
          x2: 150,
          y2: 300,
          distance: 150,
          targetId: 'parent',
        },
      ]),
    );
  });
});
