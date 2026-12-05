import { describe, it, expect } from 'vitest';
import { computeResizeSnap } from '../../src/snapping/computeResizeSnap';
import { getFreeEdges } from '../../src/snapping/getFreeEdges';
import type { SnapTarget } from '../../src/snapping/types';

describe('getFreeEdges', () => {
  it('frees only the handled edges for every uncentered resize handle', () => {
    for (const [handle, expected] of [
      ['e', { left: false, right: true, top: false, bottom: false }],
      ['w', { left: true, right: false, top: false, bottom: false }],
      ['n', { left: false, right: false, top: true, bottom: false }],
      ['s', { left: false, right: false, top: false, bottom: true }],
      ['ne', { left: false, right: true, top: true, bottom: false }],
      ['nw', { left: true, right: false, top: true, bottom: false }],
      ['se', { left: false, right: true, top: false, bottom: true }],
      ['sw', { left: true, right: false, top: false, bottom: true }],
    ] as const) {
      expect(getFreeEdges(handle, false), handle).toEqual(expected);
    }
  });

  it('frees both edges of each handled axis when snapping around the center', () => {
    const both = { left: true, right: true, top: true, bottom: true };
    const vertical = { left: false, right: false, top: true, bottom: true };
    expect(getFreeEdges('se', true)).toEqual(both);
    expect(getFreeEdges('nw', true)).toEqual(both);
    expect(getFreeEdges('e', true)).toEqual({
      left: true,
      right: true,
      top: false,
      bottom: false,
    });
    expect(getFreeEdges('s', true)).toEqual(vertical);
    expect(getFreeEdges('n', true)).toEqual(vertical);
  });
});

describe('computeResizeSnap', () => {
  const threshold = 5;

  it('snaps the east edge against its fixed anchor or center, and prefers a closer candidate', () => {
    const bounds = { x: 100, y: 50, width: 100, height: 80 };
    const first: SnapTarget = {
      kind: 'object',
      id: 's1',
      bounds: { x: 203, y: 0, width: 50, height: 50 },
    };
    const east = getFreeEdges('e', false);
    const anchored = computeResizeSnap(bounds, east, [first], threshold);
    expect(anchored.bounds).toEqual({ x: 100, y: 50, width: 103, height: 80 });
    expect(anchored.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 203, sourceId: 's1' }),
    );

    const centered = computeResizeSnap(
      bounds,
      getFreeEdges('e', true),
      [first],
      threshold,
    );
    expect(centered.bounds).toEqual({ x: 97, y: 50, width: 106, height: 80 });

    const closer: SnapTarget = {
      ...first,
      id: 's2',
      bounds: { ...first.bounds, x: 201 },
    };
    const nearest = computeResizeSnap(bounds, east, [first, closer], threshold);
    expect(nearest.bounds.width).toBe(101);
    expect(nearest.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 201, sourceId: 's2' }),
    );
  });

  it('left edge snaps to sibling right edge (w handle)', () => {
    // Object at x=100, width=100. Sibling right edge at 97.
    const resizedBounds = { x: 100, y: 50, width: 100, height: 80 };
    const freeEdges = getFreeEdges('w', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 47, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.x).toBe(97); // left snapped to 97
    expect(result.bounds.width).toBe(103); // grew by 3
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 97, sourceId: 's1' }),
    );
  });

  it('bottom edge snaps (s handle)', () => {
    const resizedBounds = { x: 50, y: 50, width: 80, height: 100 };
    const freeEdges = getFreeEdges('s', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 200, y: 0, width: 50, height: 148 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    // bottom was 150, sibling bottom is 148, delta=2 within threshold
    expect(result.bounds.y).toBe(50);
    expect(result.bounds.height).toBe(98); // snapped bottom to 148
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'y', value: 148, sourceId: 's1' }),
    );
  });

  it('corner snap — both axes independently (se handle)', () => {
    // right=200, bottom=150. Sibling left=202, top=148.
    const resizedBounds = { x: 100, y: 50, width: 100, height: 100 };
    const freeEdges = getFreeEdges('se', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 202, y: 148, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.x).toBe(100);
    expect(result.bounds.width).toBe(102); // right snapped to 202
    expect(result.bounds.y).toBe(50);
    expect(result.bounds.height).toBe(98); // bottom snapped to 148
    expect(result.guides).toHaveLength(2);
  });

  it('returns the original bounds and no guides for a distant or absent target', () => {
    const bounds = { x: 100, y: 100, width: 100, height: 100 };
    const distant: SnapTarget = {
      kind: 'object',
      id: 's1',
      bounds: { x: 250, y: 0, width: 50, height: 50 },
    };
    const expected = { bounds, guides: [] };
    expect(
      computeResizeSnap(bounds, getFreeEdges('e', false), [distant], threshold),
    ).toEqual(expected);
    expect(
      computeResizeSnap(bounds, getFreeEdges('se', false), [], threshold),
    ).toEqual(expected);
  });

  it('guide lines are collected correctly', () => {
    const resizedBounds = { x: 100, y: 50, width: 100, height: 100 };
    const freeEdges = getFreeEdges('e', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 200, y: 0, width: 50, height: 50 },
      },
      {
        kind: 'object',
        id: 's2',
        bounds: { x: 200, y: 200, width: 60, height: 60 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.width).toBe(100); // right=200 snaps to 200 (exact)
    const xGuides = result.guides.filter((g) => g.axis === 'x');
    expect(xGuides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 200, sourceId: 's1' }),
    );
    expect(xGuides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 200, sourceId: 's2' }),
    );
  });

  // Completeness: the moving free edge cross-matches EVERY target key
  // (left/right/centerX), not just the same-named one. Pins the 1×3 fan-out.
  it('right edge snaps to sibling centerX (cross-match)', () => {
    // moving.right = 200; sibling centerX = 198 → delta 2, snap right→198.
    const resizedBounds = { x: 100, y: 50, width: 100, height: 80 };
    const freeEdges = getFreeEdges('e', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 148, y: 0, width: 100, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.width).toBe(98); // right snapped to 198
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 198, sourceId: 's1' }),
    );
  });

  it('bottom edge snaps to sibling centerY (cross-match)', () => {
    // moving.bottom = 150; sibling centerY = 148 → delta 2, snap bottom→148.
    const resizedBounds = { x: 50, y: 50, width: 80, height: 100 };
    const freeEdges = getFreeEdges('s', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 200, y: 98, width: 50, height: 100 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.height).toBe(98); // bottom snapped to 148
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'y', value: 148, sourceId: 's1' }),
    );
  });
});
