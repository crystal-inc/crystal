import { describe, it, expect } from 'vitest';
import { computeResizeSnap } from '../../src/snapping/computeResizeSnap';
import { getFreeEdges } from '../../src/snapping/getFreeEdges';
import type { SnapTarget } from '../../src/snapping/types';

describe('getFreeEdges', () => {
  describe('without alt', () => {
    it('e handle → only right free', () => {
      expect(getFreeEdges('e', false)).toEqual({
        left: false,
        right: true,
        top: false,
        bottom: false,
      });
    });

    it('w handle → only left free', () => {
      expect(getFreeEdges('w', false)).toEqual({
        left: true,
        right: false,
        top: false,
        bottom: false,
      });
    });

    it('n handle → only top free', () => {
      expect(getFreeEdges('n', false)).toEqual({
        left: false,
        right: false,
        top: true,
        bottom: false,
      });
    });

    it('s handle → only bottom free', () => {
      expect(getFreeEdges('s', false)).toEqual({
        left: false,
        right: false,
        top: false,
        bottom: true,
      });
    });

    it('ne handle → top and right free', () => {
      expect(getFreeEdges('ne', false)).toEqual({
        left: false,
        right: true,
        top: true,
        bottom: false,
      });
    });

    it('nw handle → top and left free', () => {
      expect(getFreeEdges('nw', false)).toEqual({
        left: true,
        right: false,
        top: true,
        bottom: false,
      });
    });

    it('se handle → bottom and right free', () => {
      expect(getFreeEdges('se', false)).toEqual({
        left: false,
        right: true,
        top: false,
        bottom: true,
      });
    });

    it('sw handle → bottom and left free', () => {
      expect(getFreeEdges('sw', false)).toEqual({
        left: true,
        right: false,
        top: false,
        bottom: true,
      });
    });
  });

  describe('with alt', () => {
    it('corner handle with alt → all 4 edges free', () => {
      expect(getFreeEdges('se', true)).toEqual({
        left: true,
        right: true,
        top: true,
        bottom: true,
      });
    });

    it('nw handle with alt → all 4 edges free', () => {
      expect(getFreeEdges('nw', true)).toEqual({
        left: true,
        right: true,
        top: true,
        bottom: true,
      });
    });

    it('e handle with alt → both left and right free', () => {
      expect(getFreeEdges('e', true)).toEqual({
        left: true,
        right: true,
        top: false,
        bottom: false,
      });
    });

    it('s handle with alt → both top and bottom free', () => {
      expect(getFreeEdges('s', true)).toEqual({
        left: false,
        right: false,
        top: true,
        bottom: true,
      });
    });

    it('n handle with alt → both top and bottom free', () => {
      expect(getFreeEdges('n', true)).toEqual({
        left: false,
        right: false,
        top: true,
        bottom: true,
      });
    });
  });
});

describe('computeResizeSnap', () => {
  const threshold = 5;

  it('right edge snaps to sibling left edge (e handle)', () => {
    // Object at x=100, width=100 → right edge at 200
    // Sibling at x=203 → left edge at 203
    // Dragging right edge: right=200, within 5 of 203
    const resizedBounds = { x: 100, y: 50, width: 100, height: 80 };
    const freeEdges = getFreeEdges('e', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 203, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.x).toBe(100);
    expect(result.bounds.width).toBe(103); // snapped right to 203
    expect(result.bounds.y).toBe(50);
    expect(result.bounds.height).toBe(80);
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 203, sourceId: 's1' }),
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

  it('alt mode — symmetric snap from center (e handle)', () => {
    // Object at x=100, width=100, centerX=150
    // right edge at 200, sibling left at 203 → right snaps to 203
    // In alt mode, center stays at 150, so halfWidth = 203-150=53
    // new x = 150-53=97, new width=106
    const resizedBounds = { x: 100, y: 50, width: 100, height: 80 };
    const freeEdges = getFreeEdges('e', true);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 203, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.x).toBe(97); // 150 - 53
    expect(result.bounds.width).toBe(106); // 53 * 2
  });

  it('no snap when outside threshold', () => {
    const resizedBounds = { x: 100, y: 100, width: 100, height: 100 };
    const freeEdges = getFreeEdges('e', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 250, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds).toEqual(resizedBounds);
    expect(result.guides).toMatchObject([]);
  });

  it('empty targets → original bounds returned', () => {
    const resizedBounds = { x: 100, y: 100, width: 100, height: 100 };
    const freeEdges = getFreeEdges('se', false);

    const result = computeResizeSnap(resizedBounds, freeEdges, [], threshold);

    expect(result.bounds).toEqual(resizedBounds);
    expect(result.guides).toMatchObject([]);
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

  it('closest candidate wins when multiple exist', () => {
    // right edge at 200. Sibling1 left at 203 (delta=3), Sibling2 left at 201 (delta=1)
    const resizedBounds = { x: 100, y: 50, width: 100, height: 80 };
    const freeEdges = getFreeEdges('e', false);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 203, y: 0, width: 50, height: 50 },
      },
      {
        kind: 'object',
        id: 's2',
        bounds: { x: 201, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeResizeSnap(
      resizedBounds,
      freeEdges,
      targets,
      threshold,
    );

    expect(result.bounds.width).toBe(101); // snapped to 201 (closer)
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 201, sourceId: 's2' }),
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
