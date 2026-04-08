import { describe, it, expect } from 'vitest';
import { computeSnap } from '../../src/snapping/computeSnap';
import type { SnapTarget } from '../../src/snapping/types';

describe('computeSnap', () => {
  const threshold = 5;

  it('snaps left edge to sibling right edge', () => {
    const moving = { x: 153, y: 300, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 150, height: 100 } },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(150);
    expect(result.y).toBe(300);
    expect(result.guides).toEqual([
      { axis: 'x', value: 150, sourceId: 's1' },
    ]);
  });

  it('snaps top edge to sibling top edge (horizontal alignment)', () => {
    const moving = { x: 500, y: 52, width: 30, height: 30 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 50, width: 100, height: 100 } },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(500);
    expect(result.y).toBe(50);
    expect(result.guides).toEqual([
      { axis: 'y', value: 50, sourceId: 's1' },
    ]);
  });

  it('returns original position when all points are far', () => {
    const moving = { x: 40, y: 140, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 50, height: 50 } },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(40);
    expect(result.y).toBe(140);
    expect(result.guides).toEqual([]);
  });

  it('snaps centerX to sibling centerX when within threshold', () => {
    const moving = { x: 2, y: 200, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 100, height: 100 } },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(0);
    expect(result.guides).toContainEqual({ axis: 'x', value: 50, sourceId: 's1' });
  });

  it('snaps on both axes independently', () => {
    const moving = { x: 102, y: 52, width: 40, height: 30 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 100, height: 50 } },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(100);
    expect(result.y).toBe(50);
    expect(result.guides).toHaveLength(2);
  });

  it('picks the closest snap when multiple candidates exist', () => {
    const moving = { x: 97, y: 50, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 100, height: 100 } },
      { id: 's2', bounds: { x: 0, y: 0, width: 95, height: 100 } },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(95);
    expect(result.guides).toContainEqual({ axis: 'x', value: 95, sourceId: 's2' });
  });

  it('returns original position when no snap within threshold', () => {
    const moving = { x: 200, y: 200, width: 50, height: 50 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 0, y: 0, width: 50, height: 50 } },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(200);
    expect(result.y).toBe(200);
    expect(result.guides).toEqual([]);
  });

  it('returns original position with empty siblings', () => {
    const moving = { x: 100, y: 100, width: 50, height: 50 };

    const result = computeSnap(moving, [], threshold);

    expect(result.x).toBe(100);
    expect(result.y).toBe(100);
    expect(result.guides).toEqual([]);
  });

  it('collects all guides at same distance (multiple siblings at same snap line)', () => {
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const siblings: SnapTarget[] = [
      { id: 's1', bounds: { x: 100, y: 100, width: 80, height: 50 } },
      { id: 's2', bounds: { x: 100, y: 200, width: 60, height: 50 } },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(100);
    const xGuides = result.guides.filter(g => g.axis === 'x');
    expect(xGuides).toContainEqual({ axis: 'x', value: 100, sourceId: 's1' });
    expect(xGuides).toContainEqual({ axis: 'x', value: 100, sourceId: 's2' });
  });
});
