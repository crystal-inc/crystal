import { describe, it, expect } from 'vitest';
import { computeSnap } from '../../src/snapping/computeSnap';
import type { SnapTarget } from '../../src/snapping/types';

describe('computeSnap', () => {
  const threshold = 5;

  it('snaps left edge to sibling right edge', () => {
    const moving = { x: 153, y: 300, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 150, height: 100 },
      },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(150);
    expect(result.y).toBe(300);
    expect(result.guides).toMatchObject([
      { axis: 'x', value: 150, sourceId: 's1' },
    ]);
  });

  it('snaps top edge to sibling top edge (horizontal alignment)', () => {
    const moving = { x: 500, y: 52, width: 30, height: 30 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 50, width: 100, height: 100 },
      },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(500);
    expect(result.y).toBe(50);
    expect(result.guides).toMatchObject([
      { axis: 'y', value: 50, sourceId: 's1' },
    ]);
  });

  it('returns original position when all points are far', () => {
    const moving = { x: 40, y: 140, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 50, height: 50 },
      },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(40);
    expect(result.y).toBe(140);
    expect(result.guides).toMatchObject([]);
  });

  it('snaps centerX to sibling centerX when within threshold', () => {
    const moving = { x: 2, y: 200, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(0);
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 50, sourceId: 's1' }),
    );
  });

  it('snaps on both axes independently', () => {
    const moving = { x: 102, y: 52, width: 40, height: 30 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 100, height: 50 },
      },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(100);
    expect(result.y).toBe(50);
    expect(result.guides).toHaveLength(2);
  });

  it('picks the closest snap when multiple candidates exist', () => {
    const moving = { x: 97, y: 50, width: 100, height: 100 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 100, height: 100 },
      },
      {
        kind: 'object',
        id: 's2',
        bounds: { x: 0, y: 0, width: 95, height: 100 },
      },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(95);
    expect(result.guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 95, sourceId: 's2' }),
    );
  });

  it('returns original position when no snap within threshold', () => {
    const moving = { x: 200, y: 200, width: 50, height: 50 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 0, y: 0, width: 50, height: 50 },
      },
    ];

    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(200);
    expect(result.y).toBe(200);
    expect(result.guides).toMatchObject([]);
  });

  it('returns original position with empty siblings', () => {
    const moving = { x: 100, y: 100, width: 50, height: 50 };

    const result = computeSnap(moving, [], threshold);

    expect(result.x).toBe(100);
    expect(result.y).toBe(100);
    expect(result.guides).toMatchObject([]);
  });

  it('collects all guides at same distance (multiple siblings at same snap line)', () => {
    const moving = { x: 100, y: 0, width: 50, height: 50 };
    const siblings: SnapTarget[] = [
      {
        kind: 'object',
        id: 's1',
        bounds: { x: 100, y: 100, width: 80, height: 50 },
      },
      {
        kind: 'object',
        id: 's2',
        bounds: { x: 100, y: 200, width: 60, height: 50 },
      },
    ];
    const result = computeSnap(moving, siblings, threshold);

    expect(result.x).toBe(100);
    const xGuides = result.guides.filter((g) => g.axis === 'x');
    expect(xGuides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 100, sourceId: 's1' }),
    );
    expect(xGuides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 100, sourceId: 's2' }),
    );
  });

  // ── Completeness: every moving like-axis line snaps to every target
  // like-axis line (full 3×3 cross-match per axis). Pins the behavior that
  // a moving LEFT can snap to a target RIGHT/CENTER, a moving CENTER to a
  // target edge, etc. — not just same-key-to-same-key. ──
  describe('cross-axis line matching (3×3)', () => {
    it('moving right edge snaps to sibling left edge (adjacency on the other side)', () => {
      // moving.right = 100, sibling.left = 98 → delta 2, snap right→98.
      const moving = { x: 0, y: 300, width: 100, height: 100 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 98, y: 0, width: 150, height: 100 },
        },
      ];
      const result = computeSnap(moving, siblings, threshold);
      // right snaps to 98 → x shifts by -2.
      expect(result.x).toBe(-2);
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'x', value: 98, sourceId: 's1' }),
      );
    });

    it('moving left edge snaps to sibling centerX', () => {
      // sibling centerX = 50; moving.left = 52 → delta 2, snap left→50.
      const moving = { x: 52, y: 300, width: 40, height: 40 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 0, width: 100, height: 100 },
        },
      ];
      const result = computeSnap(moving, siblings, threshold);
      expect(result.x).toBe(50);
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'x', value: 50, sourceId: 's1' }),
      );
    });

    it('moving centerX snaps to sibling right edge', () => {
      // sibling right = 150; moving centerX = 148 (x=128,w=40) → delta 2.
      const moving = { x: 128, y: 300, width: 40, height: 40 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 0, width: 150, height: 100 },
        },
      ];
      const result = computeSnap(moving, siblings, threshold);
      // centerX snaps to 150 → x = 150 - 20 = 130.
      expect(result.x).toBe(130);
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'x', value: 150, sourceId: 's1' }),
      );
    });

    it('moving bottom edge snaps to sibling top edge (vertical adjacency)', () => {
      // moving.bottom = 100, sibling.top = 98 → delta 2, snap bottom→98.
      const moving = { x: 300, y: 0, width: 40, height: 100 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 98, width: 100, height: 150 },
        },
      ];
      const result = computeSnap(moving, siblings, threshold);
      expect(result.y).toBe(-2);
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'y', value: 98, sourceId: 's1' }),
      );
    });

    it('prefers the EDGE over the center on an X tie (edge-wins tie-break)', () => {
      // Sibling left=0, centerX=20 (x=0, w=40). Moving left=10 is EQUIDISTANT
      // (delta 10) from both. The large moving width keeps its OWN centerX/right far
      // from every sibling point (> threshold), so the ONLY two in-threshold
      // candidates are the edge + center at the same delta. X_TARGET_KEYS iterates
      // edges before centers and computeSnap keeps the FIRST candidate at a given
      // delta — so the snap lands on the EDGE (value 0), not the center (value 20).
      const moving = { x: 10, y: 500, width: 300, height: 40 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 0, width: 40, height: 40 },
        },
      ];
      const result = computeSnap(moving, siblings, 10);
      expect(result.x).toBe(0); // snapped left→left (edge), not left→centerX
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'x', value: 0, sourceId: 's1' }),
      );
      expect(result.guides).not.toContainEqual(
        expect.objectContaining({ axis: 'x', value: 20, sourceId: 's1' }),
      );
    });

    it('prefers the EDGE over the center on a Y tie (edge-wins tie-break)', () => {
      // Mirror on Y: sibling top=0, centerY=20 (y=0, h=40). Moving top=10 is
      // equidistant; the tall moving box keeps its own centerY/bottom far → edge wins.
      const moving = { x: 500, y: 10, width: 40, height: 300 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 0, width: 40, height: 40 },
        },
      ];
      const result = computeSnap(moving, siblings, 10);
      expect(result.y).toBe(0); // snapped top→top (edge), not top→centerY
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'y', value: 0, sourceId: 's1' }),
      );
      expect(result.guides).not.toContainEqual(
        expect.objectContaining({ axis: 'y', value: 20, sourceId: 's1' }),
      );
    });

    it('moving centerY snaps to sibling bottom edge', () => {
      // sibling bottom = 100; moving centerY = 98 (y=78,h=40) → delta 2.
      const moving = { x: 300, y: 78, width: 40, height: 40 };
      const siblings: SnapTarget[] = [
        {
          kind: 'object',
          id: 's1',
          bounds: { x: 0, y: 0, width: 100, height: 100 },
        },
      ];
      const result = computeSnap(moving, siblings, threshold);
      // centerY snaps to 100 → y = 100 - 20 = 80.
      expect(result.y).toBe(80);
      expect(result.guides).toContainEqual(
        expect.objectContaining({ axis: 'y', value: 100, sourceId: 's1' }),
      );
    });
  });
});
